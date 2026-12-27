import { useMemo } from 'react';
import {
  AddEquation,
  Color,
  CustomBlending,
  Group,
  MaxEquation,
  Mesh,
  OneFactor,
  OneMinusSrcAlphaFactor,
  PlaneGeometry,
  ShaderMaterial,
  ZeroFactor,
} from 'three';
import type { BufferGeometry, IUniform } from 'three';
import type { PieceType } from '../../engine/pieces';
import type { PieceColor } from '../types';
import { noRaycast } from '../noRaycast';
import {
  footOf,
  GLASS_HALF,
  glassUnder,
  IDENTITY,
  MIRRORED,
  mirroredPiece,
  mirrorIn,
} from './grounding';
import { LAYER } from './layers';
import { FRAME, PALETTE, PIECE_SCALE } from './palette';
import { useRetireOnUnmount } from './programs';

// How a piece stands on its glass: the shade it throws on the sheet under it,
// the light its foot's band spills round it, and its image in the polish. All
// of it lies on the glass, wherever the piece is (lifted, gliding between
// levels, falling), so it is placed from the body's own matrix as the scene's
// matrices are worked out, never by a frame callback:
//
// - The shade (one small quad): a soft dark contact where the foot meets
//   the glass, with a thin dark line at the foot itself, under the glow of its band, and the piece's shadow, lying one way
//   across the sheet from the key light, which rides with the camera
//   (pieces.tsx): as long as the piece is tall, sharp at the foot and softer
//   and fainter toward its end. Round the foot, the level's light spills from
//   its band onto the sheet. As the piece rises it all softens and fades.
// - The image: the whole piece mirrored in the sheet, as glass gives it back:
//   by Fresnel, faint from above and stronger the lower the view (Schlick,
//   both faces of the sheet), clearer in the polished dark squares than in the
//   frosted light ones, and fading evenly to nothing a little over half way
//   up the piece (MIRRORED), as a sheet that is not quite flat blurs what
//   stands off it, so no head or cross is left on the glass by itself. It is a
//   coarse copy of that much of the piece (grounding.ts) shaded per vertex. Its depth is the glass's own,
//   where the eye's ray meets the sheet, so whatever stands in front of that
//   point hides it, and it writes none; joined by the brighter (never summed),
//   so no fold of it doubles.
//
// Neither is drawn from under its sheet, past its edge, for a piece still
// forming, or for one burning away (fx.tsx draws that one itself).

/** The body's own uniforms (bodyMaterial), shared, so the glass follows the piece with no frame of its own. */
type BodyUniforms = Record<string, IUniform>;

/** A body's uniform, or a constant where its shader has none by that name. */
const shared = (body: BodyUniforms, name: string, value: number): IUniform =>
  body[name] ?? { value };

/** What only the lobby's kings have (LobbyKing.tsx): their fade, their leaving in light, and the half a coin's side draws. */
const lobby = (body: BodyUniforms) => ({
  uFade: shared(body, 'uFade', 1),
  uGone: shared(body, 'uGone', 0),
  uHalf: shared(body, 'uHalf', 0),
});

const f = (n: number) => n.toFixed(4);

// --- The shade and the spill -----------------------------------------------------------

/** Half the side of the shade's quad (world units). */
const SHADE_HALF = 0.82;
const shadeQuad = new PlaneGeometry(SHADE_HALF * 2, SHADE_HALF * 2).rotateX(-Math.PI / 2);

const shadeVertex = /* glsl */ `
  varying vec2 vP;
  varying vec2 vWorld;
  varying vec2 vAway;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vP = position.xz;
    vWorld = w.xz;
    // The key rides with the camera (pieces.tsx): the shadow lies away from
    // it, this far for each unit of height
    vec3 key = normalize((vec4(-0.62, 0.6, 0.5, 0.0) * viewMatrix).xyz);
    vAway = -key.xz / max(length(key.xz), 1e-3) * min(length(key.xz) / max(key.y, 0.35), 1.1);
    gl_Position = projectionMatrix * viewMatrix * w;
  }`;

const shadeFragment = /* glsl */ `
  uniform vec3 uBand;
  uniform float uLift;
  uniform float uForm;
  uniform float uUpright;
  uniform float uHaze;
  uniform float uHover;
  uniform float uHold;
  uniform float uFade;
  uniform float uGone;
  uniform float uHalf;
  varying vec2 vP;
  varying vec2 vWorld;
  varying vec2 vAway;
  uniform float uTall;
  uniform float uFoot;
  void main() {
    if (vP.x * uHalf < 0.0) discard;
    vec2 out2 = abs(vWorld);
    if (max(out2.x, out2.y) > ${f(GLASS_HALF)}) discard;
    float r = length(vP);
    float off = max(r - uFoot, 0.0);
    // Off the glass, the contact goes at once and the shadow slowly
    float near = exp(-uLift / 0.035);
    float far = exp(-uLift / 0.3);
    // (leaning a little away from the key, into the shadow, and out to
    // nothing with no edge of its own)
    float under = max(length(vP - vAway * 0.03) - uFoot, 0.0) / (0.2 + 0.3 * uLift);
    float ring = 0.46 * pow(1.0 - smoothstep(0.0, 1.0, under), 1.6) * near;
    // The shadow: the foot's own width at the piece, narrower and softer
    // along it, out to where the piece's top falls
    vec2 along = vAway * min(uTall, ${f(SHADE_HALF * 0.72)});
    vec2 from = vP - vAway * uLift * 0.5;
    float k = clamp(dot(from, along) / max(dot(along, along), 1e-4), 0.0, 1.0);
    float width = uFoot * mix(0.88, 0.5, smoothstep(0.0, 0.7, k));
    float soft = 0.06 + 0.11 * k + 0.2 * uLift;
    float fall = 1.0 - smoothstep(width - soft, width + soft, length(from - along * k));
    fall *= mix(0.74, 0.5, k) * far;
    // Where the foot meets the glass: a thin dark line, soft on its outside
    // (about 60% dark with the penumbra it lies in)
    float contact = 0.3 * (1.0 - smoothstep(0.0, 0.045, off)) * near;
    float shade = 1.0 - (1.0 - ring) * (1.0 - fall) * (1.0 - contact);
    // The band's light on the sheet, from just outside that line
    float spill = (0.26 * exp(-off / 0.06) + 0.08 * exp(-off / 0.16)) * smoothstep(0.008, 0.035, off);
    spill *= mix(near, 1.0, 0.35) * far * (1.0 - 0.45 * fall);
    spill *= (1.0 + 0.7 * uHover + 0.7 * uHold) * (1.0 - 0.5 * uHaze);
    // Out to nothing by the quad's edge
    float edge = 1.0 - smoothstep(${f(SHADE_HALF * 0.7)}, ${f(SHADE_HALF)}, r);
    float on = edge * smoothstep(0.55, 1.0, uForm) * uUpright * uFade * (1.0 - uGone);
    vec3 light = linearToOutputTexel(vec4(uBand, 1.0)).rgb * spill;
    gl_FragColor = vec4(light, shade) * on;
    if (max(shade, spill) * on < 0.003) discard;
  }`;

/** The shade and the spill under a piece `tall` and with a `foot` this wide in the world (premultiplied: its light added, what lies under dimmed). */
export const shadeMaterial = (body: BodyUniforms, tall: number, foot: number) =>
  new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: CustomBlending,
    blendSrc: OneFactor,
    blendDst: OneMinusSrcAlphaFactor,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
    uniforms: {
      uBand: body.uBand ?? { value: new Color('#ffffff') },
      uForm: shared(body, 'uForm', 1),
      uHaze: shared(body, 'uHaze', 0),
      uHover: shared(body, 'uHover', 0),
      uHold: shared(body, 'uHold', 0),
      ...lobby(body),
      uLift: { value: 0 },
      uTall: { value: tall },
      uFoot: { value: foot },
      uUpright: { value: 1 },
    },
    vertexShader: shadeVertex,
    fragmentShader: shadeFragment,
  });

// --- The image in the glass --------------------------------------------------------------

const imageVertex = /* glsl */ `
  uniform float uPlane;
  uniform vec3 uColor;
  uniform vec3 uBand;
  uniform vec3 uCheckColor;
  uniform float uCheck;
  uniform float uKey;
  uniform float uAmbient;
  uniform vec3 uRim;
  varying vec3 vImage;
  varying vec3 vWorld;
  varying float vShown;
  varying float vSide;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vSide = position.x;
    vWorld = w.xyz;
    // Lit as the piece itself is (pieces.tsx's key and sky, wrapped and
    // simple), its normal turned back out of the mirror
    vec3 n = normalize(mat3(modelMatrix) * normal) * vec3(1.0, -1.0, 1.0);
    vec3 key = normalize((vec4(-0.62, 0.6, 0.5, 0.0) * viewMatrix).xyz);
    float lit = max((dot(n, key) + 0.18) / 1.18, 0.0) * uKey;
    float light = (lit + (0.27 + 0.17 * n.y) * uAmbient) * mix(1.0, uv.x, 0.6);
    // (its metal parts as the body: nothing in the image outshines it)
    vImage = uColor * light;
    vImage = mix(vImage, uCheckColor * (dot(vImage, vec3(0.3, 0.6, 0.1)) * 1.45 + 0.03), 0.7 * uCheck);
    // The foot's band gives its own light
    if (uv.y > 3.5) vImage = uBand * 0.95;
    // The outline of both armies catches the night, so the dark one shows too
    float turn = 1.0 - abs(dot(n, normalize(cameraPosition - w.xyz) * vec3(1.0, -1.0, 1.0)));
    vImage += uRim * turn * turn * uv.x;
    // Less and less of it with height, gone well under its head
    vShown = position.y;
    // Under the sheet: nothing to see in it
    if (cameraPosition.y <= uPlane + 0.02) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    gl_Position = projectionMatrix * viewMatrix * w;
    // Its depth is the glass's, where this ray meets it (a plane's depth is
    // even across the screen, so it holds between the vertices too)
    vec3 ray = w.xyz - cameraPosition;
    vec3 at = cameraPosition + ray * ((uPlane - cameraPosition.y) / ray.y);
    vec4 c = projectionMatrix * viewMatrix * vec4(at, 1.0);
    gl_Position.z = c.z / c.w * gl_Position.w;
  }`;

const imageFragment = /* glsl */ `
  uniform float uPlane;
  uniform float uLevel;
  uniform float uForm;
  uniform float uHaze;
  uniform float uEnd;
  varying vec3 vImage;
  varying vec3 vWorld;
  uniform float uFade;
  uniform float uGone;
  uniform float uHalf;
  varying float vShown;
  varying float vSide;
  void main() {
    if (vSide * uHalf < 0.0) discard;
    vec3 ray = vWorld - cameraPosition;
    vec2 at = (cameraPosition + ray * ((uPlane - cameraPosition.y) / ray.y)).xz;
    vec2 out2 = abs(at);
    if (max(out2.x, out2.y) > ${f(GLASS_HALF)}) discard;
    // Schlick's Fresnel for glass, from both its faces, over what they give back
    float facing = abs(ray.y) / length(ray);
    float fresnel = 0.04 + 0.96 * pow(1.0 - facing, 5.0);
    float back = 2.0 * fresnel / (1.0 + fresnel);
    // The frosted squares hold less of an image than the polished ones
    // (vec2: files run along +x, ranks along -z, as plates.tsx's cells)
    vec2 cell = floor(clamp((at * vec2(1.0, -1.0) + ${f(FRAME.half)}) / ${f(FRAME.pitch)}, 0.0, 4.999));
    float polish = mix(1.0, 0.78, mod(cell.x + cell.y + uLevel, 2.0));
    float height = clamp(vShown / uEnd, 0.0, 1.0);
    float off = max(uPlane - vWorld.y - vShown * ${f(PIECE_SCALE)}, 0.0);
    float shown = exp(-off / 0.36) * pow(1.0 - height, 2.1);
    vec3 col = vImage * back * polish * shown * smoothstep(0.55, 1.0, uForm) * (1.0 - 0.4 * uHaze) * uFade * (1.0 - uGone);
    if (max(col.r, max(col.g, col.b)) < 0.0005) discard;
    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
  }`;

/** How each army's image is lit: its own colours (PALETTE), its share of the key and the sky (the charcoal's as its polish gives them back), and its rim. */
const IMAGE = {
  white: {
    color: PALETTE.porcelain,
    key: 0.8,
    ambient: 1,
    rim: 0.05,
  },
  black: {
    color: PALETTE.charcoal,
    key: 9,
    ambient: 5.5,
    rim: 0.55,
  },
} as const;

/** The image of a piece in its glass; `end` is the height (piece units) it has faded out by. */
export const imageMaterial = (body: BodyUniforms, color: PieceColor, end: number) => {
  const look = IMAGE[color];
  return new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: CustomBlending,
    blendEquation: MaxEquation,
    blendSrc: OneFactor,
    blendDst: OneFactor,
    // (what is under it keeps its share of the glass over it: THROUGH_GLASS)
    blendEquationAlpha: AddEquation,
    blendSrcAlpha: ZeroFactor,
    blendDstAlpha: OneFactor,
    uniforms: {
      uColor: { value: new Color(look.color) },
      uKey: { value: look.key },
      uAmbient: { value: look.ambient },
      uRim: { value: new Color(PALETTE.charcoalRim).multiplyScalar(look.rim) },
      uBand: body.uBand ?? { value: new Color('#ffffff') },
      uCheckColor: { value: new Color(PALETTE.check) },
      uCheck: shared(body, 'uCheck', 0),
      uForm: shared(body, 'uForm', 1),
      uHaze: shared(body, 'uHaze', 0),
      ...lobby(body),
      uPlane: { value: 0 },
      uLevel: { value: 0 },
      uEnd: { value: end },
    },
    vertexShader: imageVertex,
    fragmentShader: imageFragment,
  });
};

// --- Where they lie ----------------------------------------------------------------------

/** How far over its sheet the shade lies, clear of the glass's own plane. */
const OVER = 0.003;

/**
 * The shade and the image of the piece this group stands beside (its parent
 * is the body's frame): as the scene's matrices are worked out, both are
 * placed on the glass under the piece, from the parent's matrix alone. Off
 * the glass altogether (a piece drawn on its own), neither is drawn.
 */
export class Standing extends Group {
  readonly shade: Mesh<PlaneGeometry, ShaderMaterial>;
  readonly image: Mesh<BufferGeometry, ShaderMaterial>;
  /** Whether there is glass under the piece. */
  private over = true;

  constructor(shade: ShaderMaterial, image: ShaderMaterial, geometry: BufferGeometry) {
    super();
    this.name = 'standing';
    this.shade = new Mesh(shadeQuad, shade);
    this.shade.name = 'shade';
    this.shade.renderOrder = LAYER.shadow - 0.5;
    this.image = new Mesh(geometry, image);
    this.image.name = 'image';
    this.image.renderOrder = LAYER.reflection;
    for (const mesh of [this.shade, this.image]) {
      mesh.raycast = noRaycast;
      mesh.matrixAutoUpdate = false;
      this.add(mesh);
    }
  }

  /** Places both on the glass under the body. */
  private place() {
    const body = this.parent?.matrixWorld ?? IDENTITY;
    this.matrixWorld.copy(body);
    const e = body.elements;
    const plane = glassUnder(e[13]);
    const over = plane !== null && Math.max(Math.abs(e[12]), Math.abs(e[14])) < GLASS_HALF;
    // (only as it changes: a frame drawn in part hides what lies outside it
    // by the same flag, damage.ts)
    if (over !== this.over) this.shade.visible = this.image.visible = this.over = over;
    if (plane === null || !over) return;
    const level = FRAME.levelY.indexOf(plane);
    mirrorIn(plane, body, this.image.matrixWorld);
    const image = this.image.material.uniforms;
    image.uPlane.value = plane;
    image.uLevel.value = level;
    // Level on the sheet, whichever way the body leans or turns
    this.shade.matrixWorld.makeTranslation(e[12], plane + OVER, e[14]);
    const shade = this.shade.material.uniforms;
    shade.uLift.value = Math.max(e[13] - plane, 0);
    // A fallen king throws none of a standing piece's
    const upright = e[5] / (Math.hypot(e[4], e[5], e[6]) || 1);
    shade.uUpright.value = Math.min(Math.max((upright - 0.7) / 0.28, 0), 1);
  }

  override updateMatrixWorld() {
    this.place();
  }

  override updateWorldMatrix(updateParents: boolean) {
    if (updateParents) this.parent?.updateWorldMatrix(true, false);
    this.place();
  }
}

/** A piece on its glass (see above): beside the body's mesh, in the same frame, with its material. */
export const OnGlass = ({
  type,
  color,
  body,
}: {
  type: PieceType;
  color: PieceColor;
  body: ShaderMaterial;
}) => {
  const standing = useMemo(() => {
    const geometry = mirroredPiece(type);
    const top = geometry.userData.top as number;
    return new Standing(
      shadeMaterial(body.uniforms, top * PIECE_SCALE, footOf(geometry) * PIECE_SCALE),
      imageMaterial(body.uniforms, color, top * MIRRORED),
      geometry,
    );
  }, [type, color, body]);
  useRetireOnUnmount(standing.shade.material);
  useRetireOnUnmount(standing.image.material);
  return <primitive object={standing} />;
};
