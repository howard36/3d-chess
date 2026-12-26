import { useMemo } from 'react';
import {
  Color,
  CustomBlending,
  Group,
  MaxEquation,
  Mesh,
  OneFactor,
  OneMinusSrcAlphaFactor,
  PlaneGeometry,
  ShaderMaterial,
} from 'three';
import type { Box3, BufferGeometry, IUniform } from 'three';
import type { PieceType } from '../../engine/pieces';
import type { PieceColor } from '../types';
import { noRaycast } from '../noRaycast';
import {
  GLASS_HALF,
  glassUnder,
  IDENTITY,
  MIRRORED_SHARE,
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
// - The shade (one small quad): a tight dark core where the foot meets the
//   glass, and a wider, softer one leaning away from the key light, which
//   rides with the camera (pieces.tsx). Round the foot, the level's light
//   spills from its band onto the sheet. As the piece rises it all softens
//   and fades.
// - The image: the piece mirrored in the sheet, as glass gives it back: by
//   Fresnel, faint from above and stronger the lower the view (Schlick, both
//   faces of the sheet), clearer in the polished dark squares than in the
//   frosted light ones, and fading with height, as a sheet that is not quite
//   flat blurs what stands off it. It is a coarse copy of the piece's lower
//   part (grounding.ts) shaded per vertex. Its depth is the glass's own, where
//   the eye's ray meets the sheet, so whatever stands in front of that point
//   hides it, and it writes none; joined by the brighter (never summed), so no
//   fold of it doubles.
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

/** The radius of a piece's foot, in the world: where its shade starts. */
const FOOT = 0.27 * PIECE_SCALE;

// --- The shade and the spill -----------------------------------------------------------

/** Half the side of the shade's quad (world units). */
const SHADE_HALF = 0.56;
const shadeQuad = new PlaneGeometry(SHADE_HALF * 2, SHADE_HALF * 2).rotateX(-Math.PI / 2);

const shadeVertex = /* glsl */ `
  uniform float uLift;
  varying vec2 vP;
  varying vec2 vWide;
  varying vec2 vWorld;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vP = position.xz;
    vWorld = w.xz;
    // The key rides with the camera (pieces.tsx): the soft shade leans away
    // from it, further the higher the piece
    vec3 key = normalize((vec4(-0.62, 0.6, 0.5, 0.0) * viewMatrix).xyz);
    vWide = position.xz + key.xz / max(key.y, 0.55) * (0.09 + 0.5 * uLift);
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
  varying vec2 vWide;
  varying vec2 vWorld;
  void main() {
    if (vP.x * uHalf < 0.0) discard;
    vec2 out2 = abs(vWorld);
    if (max(out2.x, out2.y) > ${f(GLASS_HALF)}) discard;
    float r = length(vP);
    float off = max(r - ${f(FOOT)}, 0.0);
    // Off the glass, the core goes at once and the soft shade slowly
    float near = exp(-uLift / 0.035);
    float far = exp(-uLift / 0.3);
    float core = exp(-off / (0.028 + 0.25 * uLift)) * near;
    float wide = exp(-dot(vWide, vWide) / (0.075 + 0.25 * uLift)) * far;
    float shade = 1.0 - (1.0 - 0.62 * core) * (1.0 - 0.6 * wide);
    // The band's light on the sheet round it
    float spill = (0.2 * exp(-off / 0.05) + 0.075 * exp(-off / 0.15)) * mix(near, 1.0, 0.35) * far;
    spill *= (1.0 + 0.7 * uHover + 0.7 * uHold) * (1.0 - 0.5 * uHaze);
    // Out to nothing by the quad's edge
    float edge = 1.0 - smoothstep(${f(SHADE_HALF * 0.7)}, ${f(SHADE_HALF)}, r);
    float on = edge * smoothstep(0.55, 1.0, uForm) * uUpright * uFade * (1.0 - uGone);
    vec3 light = linearToOutputTexel(vec4(uBand, 1.0)).rgb * spill;
    gl_FragColor = vec4(light, shade) * on;
    if (max(shade, spill) * on < 0.003) discard;
  }`;

/** The shade and the spill under a piece (premultiplied: its light added, what lies under dimmed). */
export const shadeMaterial = (body: BodyUniforms) =>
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
      uUpright: { value: 1 },
    },
    vertexShader: shadeVertex,
    fragmentShader: shadeFragment,
  });

// --- The image in the glass --------------------------------------------------------------

const imageVertex = /* glsl */ `
  uniform float uPlane;
  uniform vec3 uColor;
  uniform vec3 uAccent;
  uniform vec3 uBand;
  uniform vec3 uCheckColor;
  uniform float uCheck;
  uniform float uKey;
  uniform float uAmbient;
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
    vec3 albedo = abs(uv.y - 2.0) < 0.5 ? uAccent : uColor;
    vImage = albedo * light;
    vImage = mix(vImage, uCheckColor * (dot(vImage, vec3(0.3, 0.6, 0.1)) * 1.45 + 0.03), 0.7 * uCheck);
    // The foot's band gives its own light
    if (uv.y > 3.5) vImage = uBand * 0.95;
    // Less and less of it with height, gone by where the copy ends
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
    float polish = mix(1.0, 0.6, mod(cell.x + cell.y + uLevel, 2.0));
    float off = max(uPlane - vWorld.y, 0.0);
    float shown = exp(-off / 0.3) * (1.0 - smoothstep(0.45 * uEnd, uEnd, vShown));
    vec3 col = vImage * back * polish * shown * smoothstep(0.55, 1.0, uForm) * (1.0 - 0.4 * uHaze) * uFade * (1.0 - uGone);
    if (max(col.r, max(col.g, col.b)) < 0.0005) discard;
    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
  }`;

/** How each army's image is lit: its own colours (PALETTE) and its share of the key and the sky. */
const IMAGE = {
  white: { color: PALETTE.porcelain, accent: PALETTE.porcelainAccent, key: 0.8, ambient: 1 },
  black: { color: PALETTE.charcoal, accent: PALETTE.charcoalAccent, key: 1.5, ambient: 0.9 },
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
    uniforms: {
      uColor: { value: new Color(look.color) },
      uAccent: { value: new Color(look.accent) },
      uKey: { value: look.key },
      uAmbient: { value: look.ambient },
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
    // It draws only the copy's lower part, not all its (shared) vertices span
    const end = image.uniforms.uEnd.value as number;
    this.image.userData.damageBox = (out: Box3) => {
      if (!geometry.boundingBox) geometry.computeBoundingBox();
      out.copy(geometry.boundingBox!);
      out.max.y = Math.min(out.max.y, end * 1.1);
      return out;
    };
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
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    const end = geometry.boundingBox!.max.y * MIRRORED_SHARE;
    return new Standing(
      shadeMaterial(body.uniforms),
      imageMaterial(body.uniforms, color, end),
      geometry,
    );
  }, [type, color, body]);
  useRetireOnUnmount(standing.shade.material);
  useRetireOnUnmount(standing.image.material);
  return <primitive object={standing} />;
};
