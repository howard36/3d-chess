import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { AdditiveBlending, Color, PlaneGeometry, ShaderMaterial, Vector2 } from 'three';
import type { Mesh } from 'three';
import { PieceType } from '../../engine/pieces';
import { prefersReducedMotion } from '../motion';
import { FOOT_HEIGHT, pieceTop } from '../pieces';
import { BOARD_LOOK, SQUARES } from './boardLook';
import { LAYER, sheetOrder } from './layers';
import { ON_FLOOR, useGlide } from '../pieceMotion';
import { noRaycast } from '../noRaycast';

import type { PieceBodyProps, PieceColor } from '../types';
import { bakedSet, preloadBakedSet, wholePiece } from './occlusion';
import { FRAME, LEVEL_COLORS, PALETTE, PIECE_SCALE } from './palette';
import { smooth, toward } from './ease';
import { LEVEL_FOCUS_MS, STEP_BACK } from './focus';
import { BENEATH, overlayMaterial } from './overlay';
import { SelectionLight, selectState, stepSelection } from './selection';
import { useIntro } from '../intro/clock';
import { introDone, pieceForm, pieceRing } from '../intro/timeline';
import { useRetireOnUnmount } from './programs';
import { STUDIO_GLSL, studioMap } from './environment';
import { GRAIN_TILE, grainMap } from './glazeDetail';

// The armies: porcelain and charcoal, the shared Staunton set. Both are
// shaded by one small shader (headless browsers render in software, where the
// standard material is slow), one draw per piece: its body, collar, accent
// and foot are told apart by the part baked into each vertex, with the
// ambient occlusion baked beside it (occlusion.ts).
//
// A piece is read at some forty pixels tall, often through a sheet or two of
// glass, so everything here serves its shape. Both armies are satin and never
// polished: a highlight is a bright mark that is no part of the piece, breaks
// its outline, and moves as the view turns.
//
// They are lit as a photographer lights a set: by a small HDR studio
// (environment.ts), a softbox high on the viewer's left, tall cool strips
// behind, a panel overhead and the night round them. It rides with the
// camera (view space), so the armies look the same from both seats and from
// above. The stone gathers its light from the whole of it, and from its key
// again, carried a little way round into the shade, for form; one broad
// rough sheen lies over that (image-based lighting by the split sum).
// Crevices darken with the baked occlusion: the rook's well and the gaps of
// its battlements, the bishop's cut, the unicorn's twist, the knight's eye
// and mane, the coves under the collars. How fast the surface turns under a
// pixel spreads the sheen, so none sparkles on a small piece.
//
// The key is high on the left whatever the eye's height, so each piece has a
// lit side and a shaded one. The charcoal is a slate well over the night's
// own dark, light enough to show its form; moonlight from behind draws a cool
// edge down both sides and round the head, so it keeps its whole outline over
// the night. The parts that name a piece (its accent: the rook's sills, the
// bishop's cut, the unicorn's spiral, the queen's pearls, the king's cross,
// the knight's mane and eye) stand off the body by value: darker on the
// porcelain, lighter on the charcoal.
//
// Seen close up the stone has a grain, a roughness that strays and faint
// veins (glazeDetail.ts); at the size it is played at (`far`) it has none.
//
// Colours leave the shader as light (linear): the picture is toned once,
// whole, after the scene is drawn. A piece's own light stays under the
// display's white, so no glow gathers round it over the glass.
//
// The level: the foot's band is its level's colour (the set's foot part),
// with a dark line where the stone meets it, passing through the colours of
// the levels crossed while the piece glides. The lit glass throws a little of
// the same light up on the lower third of the body.
//
// While the pointer is on a level, the pieces on it stand forward a little,
// their edges brighter, and those on the other levels step back into a light
// haze: less contrast, a little less colour (the glass steps back further,
// plates.tsx). Gently either way: every piece stays solid and plain to read.
//
// Under the pointer a piece lifts a little, the key turns up on it, its band
// brightens, and a small soft light gathers on the glass under its base (it
// stays on the glass when the piece lifts: ON_FLOOR).
// Picked up, it lifts only a little more into its column of light
// (selection.tsx), lit faintly from below by it. In check, the whole king
// takes the check's red.

// Built and baked while the browser is idle, before the first board needs them
preloadBakedSet();

// --- The glaze ----------------------------------------------------------------------------

const glazeVertex = /* glsl */ `
  varying vec3 vN;
  varying float vUp;
  varying vec3 vView;
  varying vec3 vLocal;
  varying float vAo;
  varying float vPart;
  void main() {
    vLocal = position;
    vAo = uv.x;
    vPart = uv.y;
    // View space, where the studio stands (environment.ts); a piece is only
    // ever turned and scaled evenly, so its normals turn as it does
    vec4 at = modelViewMatrix * vec4(position, 1.0);
    vView = at.xyz;
    vN = normalize(mat3(modelViewMatrix) * normal);
    vUp = normal.y;
    gl_Position = projectionMatrix * at;
  }`;

/**
 * The pieces on the level pointed at: the share of contrast against the night
 * they gain (the haze's mirror, the same for both armies), and how much
 * brighter their edges are (Glaze.focusEdge).
 */
const FOCUS_LIFT = 0.05;
/**
 * The haze on the pieces of the other levels: the share of their contrast
 * against the night behind them that it takes, and how much of their colour
 * (never the foot band's). Both armies lose the same share, so they recede
 * alike: the porcelain dims a little, the charcoal keeps its dark body and
 * its lit edges soften. (Drawn toward a mid tone instead, the
 * charcoal lifted toward grey and stood out more against the dark, not less.)
 */
const HAZE_DEPTH = 0.18;
const HAZE_GREY = 0.15;
/** The night behind the tower, as seen (gamma-encoded): what the haze draws toward. */
const HAZE_TONE = [0.05, 0.055, 0.07];

const glazeFocus = /* glsl */ `
  #define FOCUS_LIFT ${FOCUS_LIFT.toFixed(3)}
  #define HAZE_DEPTH ${HAZE_DEPTH.toFixed(3)}
  #define HAZE_GREY ${HAZE_GREY.toFixed(3)}
  #define HAZE_TONE vec3(${HAZE_TONE.map((v) => v.toFixed(3)).join(', ')})
`;

const unit = (x: number, y: number, z: number) => {
  const l = Math.hypot(x, y, z);
  return `vec3(${[x, y, z].map((c) => (c / l).toFixed(5)).join(', ')})`;
};

/**
 * What every piece's stone and studio share: the way to the studio's key and
 * to the kicker (view space), the two skew directions the stone's tile is
 * projected along (piece space; its veins are sheets along the third), how
 * deep its slopes are and how far its roughness strays.
 */
const glazeStone = /* glsl */ `
  #define KEY ${unit(-0.78, 0.52, 0.36)}
  #define KICK ${unit(0.86, 0.24, -0.34)}
  #define GRAIN_U ${unit(-0.8455, 0.3013, 0.4408)}
  #define GRAIN_V ${unit(0.1137, -0.705, 0.7001)}
  #define GRAIN_SCALE ${(1 / GRAIN_TILE).toFixed(4)}
  #define GRAIN_BUMP 0.05
  #define FOOT ${FOOT_HEIGHT.toFixed(3)}
  #define GRAIN_ROUGH 0.4
`;

const glazeFragment = /* glsl */ `
  uniform vec3 uColor;
  uniform vec3 uBase;
  uniform vec3 uAccent;
  uniform float uAccentAbove;
  uniform vec3 uWell;
  uniform vec3 uVein;
  uniform vec3 uMoon;
  uniform vec3 uBand;
  uniform vec3 uSelect;
  uniform vec3 uCheckColor;
  uniform vec3 uBurn;
  uniform float uKey;
  uniform float uWrap;
  uniform float uAmbient;
  uniform float uKick;
  uniform float uRough;
  uniform float uSpec;
  uniform float uGraze;
  uniform float uVeins;
  uniform float uGlow;
  uniform float uOcc;
  uniform float uRelief;
  uniform float uHover;
  uniform float uHold;
  uniform float uCheck;
  uniform float uFocus;
  uniform float uFocusEdge;
  uniform float uHaze;
  uniform float uTop;
  uniform float uCut;
  uniform float uForm;
  uniform vec2 uGrainAt;
  uniform sampler2D uGrain;
  uniform mat4 modelViewMatrix;
  varying vec3 vN;
  varying float vUp;
  varying vec3 vView;
  varying vec3 vLocal;
  varying float vAo;
  varying float vPart;
  float hash(vec3 p) {
    p = fract(p * 0.3183099 + 0.1);
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }
  float noise(vec3 x) {
    vec3 i = floor(x);
    vec3 f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(
        mix(hash(i), hash(i + vec3(1, 0, 0)), f.x),
        mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x),
        f.y),
      mix(
        mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x),
        mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x),
        f.y),
      f.z);
  }
  // The split sum's second half: how much of a surface's own reflectance f0
  // it shows, and how much of white, by its roughness and the angle it is
  // seen at (Lazarov's fit of GGX, as Karis gives it)
  vec2 envBrdf(float rough, float facing) {
    vec4 r = rough * vec4(-1.0, -0.0275, -0.572, 0.022) + vec4(1.0, 0.0425, 1.04, -0.04);
    float a = min(r.x * r.x, exp2(-9.28 * facing)) * r.x + r.y;
    return vec2(-1.04, 1.04) * a + r.zw;
  }
  void main() {
    float y = vLocal.y;
    float h = y / uTop;
    // A captured piece burns away from the crown down (uCut from 0 to 1;
    // below zero, whole)
    float burn = 1.0;
    #ifdef GLAZE_CUT
    if (uCut > -0.005) {
      float e = 0.7 * (1.0 - h) + 0.3 * noise(vLocal * 20.0) - uCut;
      if (e < 0.0) discard;
      burn = smoothstep(0.0, 0.05, e);
    }
    #endif
    // The game's entrance: the piece forms from the foot up (uForm from 0 to
    // 1; at 1, whole), the capture's burn run the other way: a thin line of
    // white light rises through it, and what it leaves behind glows with its
    // level's light for a moment before it cools to its glaze
    float formed = 0.0;
    #ifdef GLAZE_FORM
    if (uForm < 1.0) {
      float e = uForm * 1.2 - 0.06 - (h + 0.09 * noise(vLocal * 16.0));
      if (e < 0.0) discard;
      burn = min(burn, smoothstep(0.0, 0.03, e));
      formed = exp(-e / 0.16) * (1.0 - uForm * uForm);
    }
    #endif
    vec3 n = normalize(vN);
    if (!gl_FrontFacing) n = -n;
    vec3 v = normalize(-vView);
    // (a pixel at a triangle's edge reads its varyings from a little outside
    // it: a normal may come out as none at all, a share past 1)
    if (!(dot(n, n) > 0.5)) n = v;
    // The world's up, in view space
    vec3 up = viewMatrix[1].xyz;
    // The part (occlusion.ts): 0 body, 1 collar, 2 accent, 3 the rook's
    // well, 4 the foot band
    bool accent = abs(vPart - 2.0) < 0.5;
    bool well = abs(vPart - 3.0) <= 0.5;
    // (its side only: the cap under the foot, seen from below, stays the
    // body's, never a coloured disc under the piece)
    bool band = vPart > 3.5 && vUp > -0.5;
    float facing = min(abs(dot(n, v)), 1.0);
    // How fast the surface turns under each pixel: the carving's own relief
    // (rounded edges catch a little more light, coves a little less, so the
    // collars, the battlements and the coronet read at a glance), and how
    // far to spread its highlights so none of them sparkles on a small piece
    vec3 nx = dFdx(n);
    vec3 ny = dFdy(n);
    vec3 px = dFdx(vView);
    vec3 py = dFdy(vView);
    float curve = 0.5 * (dot(nx, px) / max(dot(px, px), 1e-12)
      + dot(ny, py) / max(dot(py, py), 1e-12));
    // How small the piece is drawn (0 close up, 1 at the size it is played
    // at, some forty pixels tall): there the stone's grain would only break
    // it up
    float texel = sqrt(max(min(dot(px, px), dot(py, py)), 0.0)) / length(modelViewMatrix[1].xyz);
    float far = smoothstep(0.004, 0.015, texel);
    float ao = mix(1.0, clamp(vAo, 0.0, 1.0), uOcc);
    float relief = 1.0 + uRelief * clamp(curve * 0.012, -0.7, 0.7);
    float spread = min(0.16 * (dot(nx, nx) + dot(ny, ny)), 0.09);

    // The stone's face (glazeDetail.ts): never quite flat, here a little
    // rougher and there a little smoother, and its veins
    vec4 stone = texture2D(uGrain,
      vec2(dot(vLocal, GRAIN_U), dot(vLocal, GRAIN_V)) * GRAIN_SCALE + uGrainAt);
    vec2 slope = (stone.rg - 0.5) * GRAIN_BUMP * (1.0 - far);
    vec3 tilt = mat3(modelViewMatrix) * (GRAIN_U * slope.x + GRAIN_V * slope.y);
    vec3 m = normalize(n - (tilt - n * dot(n, tilt)));
    float vein = accent || well ? 0.0 : stone.a * uVeins * (1.0 - far);
    // From straight above, all that names a dark piece is its accent (the
    // king's cross, the bishop's cut, the rook's sills): it stands out there
    float above = smoothstep(0.55, 0.95, abs(dot(v, up)));
    // A touch deeper toward the foot
    vec3 albedo = accent ? uAccent * mix(1.0, uAccentAbove, above)
      : well ? uWell : mix(uBase, uColor, smoothstep(0.02, 0.42, y));
    albedo = mix(albedo, uVein, vein);
    float rough = clamp(uRough + (stone.b - 0.5) * GRAIN_ROUGH * (1.0 - far), 0.3, 1.0);

    // The matt light: the studio's whole, and its key again for form, the
    // light carried a little way round into the shade as stone lets it
    // (the key keeps its height over the board however high the eye is, so a
    // flank turned to the viewer is as light from above as from the side)
    float upward = dot(n, up);
    float kd = dot(m, vec3(KEY.x, KEY.y * up.y - KEY.z * up.z, KEY.y * up.z + KEY.z * up.y));
    float lit = max((kd + uWrap) / (1.0 + uWrap), 0.0);
    // Under the pointer the key turns up on it
    vec3 light = studioIrradiance(m) * uAmbient * ao
      + vec3(1.0, 0.985, 0.955) * lit * uKey * (1.0 + 0.32 * uHover) * mix(1.0, ao, 0.6);
    // Held, the column lights its lower body faintly from below
    float low = 1.0 - smoothstep(0.0, 0.55, h);
    float under = 0.5 + 0.5 * clamp(0.35 - upward, 0.0, 1.0);
    light += uSelect * uHold * low * under * 0.4 * ao;
    // The glass it stands on lights its foot with the level's colour, most
    // where it faces down or away from the key
    float near = 1.0 - smoothstep(0.0, 0.35, h);
    light += uBand * near * near * (0.6 - 0.4 * upward) * (1.0 - 0.6 * lit) * ao * uGlow;
    vec3 col = albedo * light * relief;

    // Its satin: the studio seen in a rough face (image-based lighting by the
    // split sum), a broad soft sheen and never a mirror. Corners shut in see
    // less of it
    vec2 ab = envBrdf(rough, facing);
    // Seen from above, a piece is almost all edge: the edges give way there
    float fromAbove = mix(1.0, 0.3, above);
    col += studioLight(reflect(-v, m), sqrt(sqrt(rough * rough * rough * rough + spread)))
      * (uSpec * ab.x + ab.y * uGraze * fromAbove) * ao * (1.0 + 0.25 * uHover);

    // The moon behind it: a cool edge down both its sides, the farther from
    // the key the brighter, that draws a piece forty pixels tall whole
    // against the night. On the level pointed at, a little brighter
    float back = dot(vec3(abs(n.x), n.yz), KICK) + 0.5 * max(upward, 0.0) * smoothstep(0.5, 0.62, h) * (1.0 - facing);
    // (an edge, never a whole flat side turned that way: the knight's cheek;
    // nor much of one in a carving, where it would be a glint: the bishop's cut)
    float rim = smoothstep(0.42, 0.95, back) * smoothstep(0.1, 0.75, 1.0 - facing) * (0.8 + 0.2 * n.x) * uKick
      * (1.0 + uFocusEdge * uFocus) * mix(ao, 1.0, 0.4) * fromAbove * (accent ? 0.35 : 1.0);
    col += uMoon * rim;
    // (its own light never blooms: only what gives light does)
    col = min(col, vec3(0.94));
    // Where the stone meets the band, a dark line
    col *= mix(0.3, 1.0, smoothstep(0.0, 0.02, y - FOOT));
    // The band at the foot: a strip of its level's light, lit a little
    // (what of it is grey is taken out: a thin strip of it tells the level)
    if (band) {
      vec3 hue = uBand - min(uBand.r, min(uBand.g, uBand.b)) * 0.85;
      col = hue * (0.62 + 0.3 * lit + 0.28 * uHover + 0.2 * uHold) * mix(1.0, ao, 0.35);
    }
    // On another level than the one pointed at: a light haze, a share of its
    // contrast against the night taken and a little of its colour, alike for
    // both armies. Worked as seen (gamma-encoded), not in linear light, so a
    // share of the charcoal's edges goes as visibly as one of the porcelain's
    // body (the king in check keeps his red, below)
    // On the level pointed at, the same in reverse, a little
    if (uHaze > 0.0 || uFocus > 0.0) {
      vec3 seen = pow(max(col, vec3(0.0)), vec3(1.0 / 2.2));
      float grey = dot(seen, vec3(0.2126, 0.7152, 0.0722));
      seen = mix(seen, vec3(grey), band ? 0.0 : HAZE_GREY * uHaze);
      seen = HAZE_TONE + (seen - HAZE_TONE) * (1.0 - HAZE_DEPTH * uHaze + FOCUS_LIFT * uFocus);
      col = pow(max(seen, vec3(0.0)), vec3(2.2));
    }
    // In check the whole king takes the red, keeping his army's value, his
    // edge burns red, and the red light under him lights his base
    if (uCheck > 0.0) {
      float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
      // Lit from below: reddest at the base, the cross still clearly red
      float fromBelow = (1.0 - smoothstep(0.0, 0.45, h)) * (0.45 + 0.55 * clamp(0.4 - upward, 0.0, 1.0));
      col = mix(col, uCheckColor * (lum * 1.45 + 0.012), uCheck * (0.5 + 0.3 * fromBelow));
      col += uCheckColor * uCheck * fromBelow * (0.08 + 0.5 * lum) * ao;
      col = mix(col, uCheckColor, clamp(uCheck * 0.5 * pow(1.0 - facing, 2.2) * fromAbove, 0.0, 1.0));
    }
    // Just formed: the level's light, cooling as the edge rises on
    col = mix(col, uBand * 1.5 + 0.1, clamp(formed * 0.8, 0.0, 1.0));
    // The burning edge: a thin line of white light
    col = mix(uBurn, col, burn);
    // (never a pixel that is not a number: the bloom would spread it)
    if (!(dot(col, col) < 1e4)) col = uBase;
    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
  }`;

interface Glaze {
  color: string;
  base: string;
  /** The parts that name a piece (the rook's sills, the bishop's cut, the king's cross, the knight's mane). */
  accent: string;
  /** How much lighter its accent is seen from straight above. */
  accentAbove: number;
  /** The floor of the rook's well. */
  well: string;
  /** Its stone's veins, seen only close up, and how much of their colour shows. */
  vein: string;
  veins: number;
  /** The key on the stone itself, and how far round into the shade it is carried. */
  key: number;
  wrap: number;
  /** The studio's light from all round. */
  ambient: number;
  /** How strong the moonlight from behind is, down both its sides. */
  kick: number;
  /** Its satin: how rough, what it reflects seen square on, and what share of a grazing edge's sheen it shows. */
  rough: number;
  spec: number;
  graze: number;
  /** How much of the level's light the glass throws back up on its foot. */
  glow: number;
  /** How much of the baked occlusion shows. */
  occlusion: number;
  /**
   * How much brighter its edges are on the level pointed at: the porcelain's
   * edge light is nearly its body's colour, so it takes more to show alike.
   */
  focusEdge: number;
  /** How much the surface's curvature lightens edges and darkens coves. */
  relief: number;
}

const GLAZE: Record<PieceColor, Glaze> = {
  white: {
    color: PALETTE.porcelain,
    base: PALETTE.porcelainBase,
    accent: PALETTE.porcelainAccent,
    accentAbove: 1,
    well: PALETTE.porcelainWell,
    vein: PALETTE.porcelainVein,
    veins: 0.4,
    key: 0.79,
    wrap: 0.42,
    ambient: 0.4,
    kick: 0.12,
    rough: 0.55,
    spec: 0.04,
    graze: 0.5,
    glow: 0.3,
    occlusion: 0.6,
    focusEdge: 0.55,
    relief: 0.15,
  },
  black: {
    color: PALETTE.charcoal,
    base: PALETTE.charcoalBase,
    accent: PALETTE.charcoalAccent,
    accentAbove: 2.2,
    well: PALETTE.charcoalWell,
    vein: PALETTE.charcoalVein,
    veins: 0.35,
    key: 1.75,
    wrap: 0.06,
    ambient: 0.2,
    kick: 0.65,
    rough: 0.62,
    spec: 0.035,
    graze: 0.5,
    glow: 0.4,
    occlusion: 0.85,
    focusEdge: 0.1,
    relief: 0.35,
  },
};

/** Where in the stone's tile each kind of piece is cut from, so no two share a vein. */
const GRAIN_AT = Object.fromEntries(
  Object.values(PieceType).map((type, i) => [
    type,
    new Vector2((i * 0.381966) % 1, (i * 0.618034) % 1),
  ]),
) as Record<PieceType, Vector2>;

const levelColors = LEVEL_COLORS.map((c) => new Color(c));

/** The colour of a fractional level, through the levels in between. */
const colorAtLevel = (level: number, out: Color) => {
  const l = Math.min(Math.max(level, 0), levelColors.length - 1);
  const k = Math.floor(l);
  const t = l - k;
  return out.copy(levelColors[k]).lerp(levelColors[Math.min(k + 1, levelColors.length - 1)], t);
};

/**
 * A piece's own material (its hover, hold, check and band ease on their
 * own). Its foot band shows the light of `level`.
 */
/**
 * Which of the glaze's passing effects a material compiles in: the entrance's
 * forming, or a capture's burn, or neither (a piece at rest). Shaders run
 * both sides of a branch on some GPUs and in software (SwiftShader, where
 * this is ~15% of a frame), so the effects are compiled out where they
 * cannot happen rather than skipped by their uniforms.
 */
type GlazeVariant = 'steady' | 'form' | 'cut';

const GLAZE_DEFINES: Record<GlazeVariant, Record<string, string>> = {
  steady: {},
  form: { GLAZE_FORM: '' },
  cut: { GLAZE_CUT: '' },
};

/** Switches a glaze material to another variant (a program change: warm it first). */
export const setGlazeVariant = (material: ShaderMaterial, variant: GlazeVariant) => {
  material.defines = { ...GLAZE_DEFINES[variant] };
  material.needsUpdate = true;
};

/** The renderers whose steady glaze program is warm (WarmPrograms, warm.tsx). */
const steadyWarm = new WeakSet<object>();
export const markGlazeWarm = (gl: object) => steadyWarm.add(gl);

export const bodyMaterial = (
  color: PieceColor,
  type: PieceType,
  level: number,
  variant: GlazeVariant = 'form',
) => {
  const g = GLAZE[color];
  // The charcoal knight's accent is its whole carved mane, all that tells it
  // from a bishop end on: a shade lighter than the others' small accents, and
  // its flat cheeks half out of the moon's light, so it shows against them
  const mane = color === 'black' && type === PieceType.Knight;
  return new ShaderMaterial({
    uniforms: {
      uColor: { value: new Color(g.color) },
      uBase: { value: new Color(g.base) },
      uAccent: { value: new Color(g.accent).multiplyScalar(mane ? 1.4 : 1) },
      uAccentAbove: { value: mane ? 1.3 : g.accentAbove },
      uWell: { value: new Color(g.well) },
      uVein: { value: new Color(g.vein) },
      uMoon: { value: new Color(PALETTE.moonRim) },
      uBand: { value: colorAtLevel(level, new Color()) },
      uSelect: { value: new Color(PALETTE.select) },
      uCheckColor: { value: new Color(PALETTE.check) },
      uBurn: { value: new Color(PALETTE.light).multiplyScalar(1.4) },
      uStudio: { value: studioMap() },
      uGrain: { value: grainMap() },
      uGrainAt: { value: GRAIN_AT[type] },
      uKey: { value: g.key },
      uWrap: { value: g.wrap },
      uAmbient: { value: g.ambient },
      uKick: { value: mane ? g.kick * 0.5 : g.kick },
      uRough: { value: g.rough },
      uSpec: { value: g.spec },
      uGraze: { value: g.graze },
      uVeins: { value: g.veins },
      uGlow: { value: g.glow },
      uOcc: { value: g.occlusion },
      uRelief: { value: g.relief },
      uHover: { value: 0 },
      uHold: { value: 0 },
      uCheck: { value: 0 },
      uFocus: { value: 0 },
      uFocusEdge: { value: g.focusEdge },
      uHaze: { value: 0 },
      uTop: { value: pieceTop(bakedSet(), type) },
      uCut: { value: -1 },
      uForm: { value: 1 },
    },
    defines: { ...GLAZE_DEFINES[variant] },
    vertexShader: glazeVertex,
    fragmentShader: glazeFocus + glazeStone + STUDIO_GLSL + glazeFragment,
  });
};

/**
 * A piece's own material, retired with the caller (a board made again keeps its program): what PieceBody draws, and
 * what an effect that redraws a piece (a capture) should use so the piece
 * looks the same.
 */
export const usePieceMaterial = (
  color: PieceColor,
  type: PieceType,
  level: number,
  variant: GlazeVariant = 'form',
) => {
  // (the variant as the material is made; setGlazeVariant changes it after)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const material = useMemo(() => bodyMaterial(color, type, level, variant), [color, type, level]);
  useRetireOnUnmount(material);
  return material;
};

// --- The hover light on the glass -------------------------------------------------------------

// A small soft light inside the base of a hovered piece, in its level's colour
// (LEVEL_COLORS, blended between levels while gliding) lifted toward white.

const poolVertex = /* glsl */ `
  varying vec2 vP;
  void main() {
    vP = position.xz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;

const poolFragment = /* glsl */ `
  uniform vec3 uColor;
  uniform float uPool;
  varying vec2 vP;
  void main() {
    float r = length(vP);
    float a = exp(-r * r / (0.13 * 0.13)) * (1.0 - smoothstep(0.16, 0.24, r)) * 0.4 * uPool;
    if (a < 0.003) discard;
    gl_FragColor = vec4(mix(uColor, vec3(1.0), 0.5), min(a, 1.0));
    #include <colorspace_fragment>
  }`;

const poolPlane = new PlaneGeometry(1.1, 1.1).rotateX(-Math.PI / 2);

export const poolMaterial = (level: number) =>
  overlayMaterial({
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
    uniforms: {
      uColor: { value: colorAtLevel(level, new Color()) },
      uPool: { value: 0 },
    },
    vertexShader: poolVertex,
    fragmentShader: poolFragment,
  });

// --- A piece's footing ------------------------------------------------------------------------

// A board covers the ones behind it but never their pieces (layers.ts), so a
// piece seen through a board has to tell that it stands on another. Where a
// nearer board covers its square, the middle of the square shows through all
// the same, in its own level's shade, softly, gone before its edge: its whole
// square, ruled round, tells the square more surely, but a row of them is a
// second checker over the first, the very thing the boards are solid for.
// And every piece stands in a small pool of its level's light, a breath of it
// on an open square and more on a covered one.

/** How much of a covered square shows through at its middle. */
const WINDOW = 0.7;
/** How bright the pool is (linear light, of its level's colour), and its share on an open square. */
const POOL = 0.1;
const POOL_OPEN = 0.4;

const footingVertex = /* glsl */ `
  varying vec2 vAt;
  varying float vCovered;
  varying float vStands;
  varying float vLight;
  void main() {
    vec3 at = modelMatrix[3].xyz;
    vec4 w = modelMatrix * vec4(position, 1.0);
    // Along the board's own sides, whatever way the piece is turned
    vAt = (w.xz - at.xz) / ${FRAME.pitch.toFixed(4)};
    // Whether a board lies between its square and the eye (eased in at that
    // board's edge), and how far it is off its own (gliding between levels,
    // it stands on none)
    vCovered = 0.0;
    float off = 1e3;
    float level = 0.0;
    for (int k = 0; k < ${FRAME.levelY.length}; k++) {
      float h = ${FRAME.levelY[0].toFixed(4)} + ${(FRAME.levelY[1] - FRAME.levelY[0]).toFixed(4)} * float(k);
      if (abs(at.y - h) < off) {
        off = abs(at.y - h);
        level = float(k);
      }
      float d = at.y - cameraPosition.y;
      float t = (h - cameraPosition.y) / (abs(d) < 1e-4 ? 1e-4 : d);
      vec2 q = abs(cameraPosition.xz + (at.xz - cameraPosition.xz) * t);
      if (t > 0.0 && t < 1.0 && abs(h - at.y) > 0.1)
        vCovered = max(vCovered, 1.0 - smoothstep(0.1, 0.45, max(q.x, q.y) - ${FRAME.half.toFixed(4)}));
    }
    vStands = 1.0 - smoothstep(0.06, 0.3, off);
    vec2 square = floor((at.xz * vec2(1.0, -1.0) + ${FRAME.half.toFixed(4)}) / ${FRAME.pitch.toFixed(4)});
    vLight = mod(square.x + square.y + level, 2.0);
    gl_Position = projectionMatrix * viewMatrix * w;
  }`;

const footingFragment = /* glsl */ `
  uniform vec3 uColor;
  uniform vec3 uLight;
  uniform vec3 uDark;
  uniform float uShow;
  uniform float uOpen;
  varying vec2 vAt;
  varying float vCovered;
  varying float vStands;
  varying float vLight;
  vec4 over(vec4 dst, vec3 c, float a) {
    return vec4(c * a + dst.rgb * (1.0 - a), a + dst.a * (1.0 - a));
  }
  void main() {
    ${
      BOARD_LOOK.wholeSquares
        ? `
    float side = max(abs(vAt.x), abs(vAt.y));
    float w = max(fwidth(side), 1e-4);
    float shape = 1.0 - smoothstep(0.5, 0.5 + w, side);`
        : `
    // A square with round, soft corners, inside the circle its edges touch
    float shape = 1.0 - smoothstep(0.15, 1.0, length(max(abs(vAt) - 0.14, 0.0)) / 0.3);`
    }
    float window = vCovered * vStands * uShow * uOpen * shape;
    vec4 c = vec4(mix(uDark, uLight, vLight), 1.0) * window * ${WINDOW.toFixed(2)};
    float r = length(vAt);
    float pool = exp(-r * r / 0.09) * (1.0 - smoothstep(0.36, 0.5, r));
    c = over(c, uColor * ${POOL.toFixed(3)}, pool * mix(${POOL_OPEN.toFixed(2)}, 1.0, vCovered) * vStands * uShow);
    ${BOARD_LOOK.wholeSquares ? 'c = over(c, uColor, smoothstep(0.494 - 1.5 * w, 0.494 - 0.5 * w, side) * window * 0.35);' : ''}
    if (c.a < 0.002) discard;
    gl_FragColor = vec4(c.rgb / c.a, c.a);
    #include <colorspace_fragment>
  }`;

/**
 * As wide as a square (piece units): the patch and the pool stay in the circle
 * its edges touch, so they fit however the piece is turned, and no wider, as a
 * frame that moves a piece redraws its rect (damage.ts). A whole square needs
 * its corners' room.
 */
const FOOTING_SIZE = (BOARD_LOOK.wholeSquares ? 1.42 : 1) / PIECE_SCALE;
const footingPlane = new PlaneGeometry(FOOTING_SIZE, FOOTING_SIZE).rotateX(-Math.PI / 2);

const footingMaterial = () =>
  new ShaderMaterial({
    ...BENEATH,
    uniforms: {
      uColor: { value: new Color() },
      uLight: { value: new Color() },
      uDark: { value: new Color() },
      uShow: { value: 1 },
      uOpen: { value: 1 },
    },
    vertexShader: footingVertex,
    fragmentShader: footingFragment,
  });

// --- The ring of light under a piece as it forms (the game's entrance) ------------------------

// As a piece forms, a flash of its level's light on the glass at its foot, and
// a ring spreading from it across its square and fading, like a stone dropped
// in still water, in light.

const ringFragment = /* glsl */ `
  uniform vec3 uColor;
  uniform float uRing;
  varying vec2 vP;
  void main() {
    float r = length(vP);
    float k = uRing;
    float radius = mix(0.2, 0.56, 1.0 - pow(1.0 - k, 3.0));
    float fade = (1.0 - k) * smoothstep(0.0, 0.06, k);
    float fw = max(fwidth(r), 1e-4);
    float line = exp(-pow((r - radius) / max(0.022, fw), 2.0));
    float flash = exp(-r * r / (0.26 * 0.26)) * (1.0 - smoothstep(0.02, 0.4, k)) * smoothstep(0.0, 0.04, k);
    float a = (line * 0.95 + flash * 0.7) * fade;
    if (a < 0.003) discard;
    gl_FragColor = vec4(mix(uColor, vec3(1.0), 0.3 + 0.4 * line * (1.0 - k)), min(a, 1.0));
    #include <colorspace_fragment>
  }`;

const ringPlane = new PlaneGeometry(1.5, 1.5).rotateX(-Math.PI / 2);

/** The ring under a forming piece, `progress` (0 to 1, set each frame) through its life. */
const FormRing = ({ level, progress }: { level: number; progress: { current: number } }) => {
  const material = useMemo(
    () =>
      overlayMaterial({
        blending: AdditiveBlending,
        uniforms: { uColor: { value: colorAtLevel(level, new Color()) }, uRing: { value: 0 } },
        vertexShader: poolVertex,
        fragmentShader: ringFragment,
      }),
    [level],
  );
  useRetireOnUnmount(material);
  useFrame(() => {
    material.uniforms.uRing.value = progress.current;
  });
  return (
    <mesh
      geometry={ringPlane}
      material={material}
      position={[0, 0.006, 0]}
      renderOrder={LAYER.shadow}
      raycast={noRaycast}
    />
  );
};

// --- The piece -------------------------------------------------------------------------------

/** Rates of the eases (per second): hover in, hold, the check light. */
const HOVER_RATE = 1 / 0.18;
const HOLD_RATE = 1 / 0.28;
const CHECK_RATE = 1 / 0.25;
/** How long a piece picked up without motion goes on asking for frames. */
const STILL_MS = 100;

/**
 * A Staunton piece in porcelain or charcoal, with its level band, its light on
 * the glass under the pointer, and its column of light when held. PieceMesh's
 * Lift raises it.
 */
export const PieceBody = (props: PieceBodyProps) => {
  const { type, color, selected, hovered, inCheck } = props;
  const focus = props.focus ?? 0;
  const { level } = props;
  const invalidate = useThree((s) => s.invalidate);
  const glide = useGlide();
  const still = useMemo(prefersReducedMotion, []);

  // (its band's colour is set every frame: one material whatever the level).
  // Forming until the entrance is over, then at rest, once that program is
  // warm (so the change never links a program in a frame)
  const gl = useThree((s) => s.gl);
  const intro = useIntro();
  const glaze = useRef<GlazeVariant>(
    steadyWarm.has(gl) && introDone(intro.plan, intro.t) ? 'steady' : 'form',
  );
  const body = usePieceMaterial(color, type, 0, glaze.current);
  const footing = useMemo(footingMaterial, []);
  useRetireOnUnmount(footing);
  const ground = useRef<Mesh>(null);
  const floorMaterial = useMemo(() => poolMaterial(level), [level]);
  useEffect(() => () => floorMaterial.dispose(), [floorMaterial]);
  const top = pieceTop(bakedSet(), type);

  // Eased weights; the floor light and the held light are mounted only while
  // they show
  const weights = useRef({ hover: 0, hold: 0, check: 0, focus: 0 });
  const held = useRef(selectState());
  const [awake, setAwake] = useState(false);
  const [lit, setLit] = useState(false);
  // The game's entrance: the piece forms at its arrival (intro/timeline.ts),
  // its ring on the glass mounted only until it has faded
  const arrival = props.arrival ?? 0;
  const [forming, setForming] = useState(() => !introDone(intro.plan, intro.t));
  const ring = useRef(0);
  if ((hovered || selected) && !awake) setAwake(true);
  if (selected && !lit) setLit(true);
  useEffect(() => invalidate(), [hovered, selected, inCheck, focus, invalidate]);

  useFrame(({ camera }, delta) => {
    const dt = Math.min(delta, 1 / 20);
    const w = weights.current;
    const hover = toward(w.hover, hovered && !selected ? 1 : 0, dt * HOVER_RATE);
    const hold = toward(w.hold, selected ? 1 : 0, dt * HOLD_RATE);
    const c = toward(w.check, inCheck ? 1 : 0, dt * CHECK_RATE);
    // At the glass's pace (plates.tsx)
    const fo = toward(w.focus, focus, (dt * 1000) / LEVEL_FOCUS_MS);
    let moving = hover !== w.hover || hold !== w.hold || c !== w.check || fo !== w.focus;
    w.hover = hover;
    w.hold = hold;
    w.check = c;
    w.focus = fo;
    const showing = stepSelection(held.current, selected, dt * 1000, still);
    const u = body.uniforms;
    u.uHover.value = smooth(hover);
    u.uHold.value = smooth(hold) * held.current.strength;
    u.uCheck.value = smooth(c);
    u.uFocus.value = Math.max(fo, 0);
    u.uHaze.value = Math.max(-fo, 0);
    if (forming) {
      u.uForm.value = pieceForm(intro.plan, arrival, intro.t);
      ring.current = pieceRing(intro.plan, arrival, intro.t);
      if (ring.current >= 1 && u.uForm.value >= 1) setForming(false);
    } else {
      u.uForm.value = 1;
      // Formed: the same glaze without the forming (no redraw needed)
      if (glaze.current !== 'steady' && steadyWarm.has(gl)) {
        glaze.current = 'steady';
        setGlazeVariant(body, 'steady');
      }
    }
    const f = floorMaterial.uniforms;
    f.uPool.value = smooth(hover);
    // While gliding, the band and the pool pass through the colours of the
    // levels crossed
    const l = glide
      ? glide.fromLevel + (glide.toLevel - glide.fromLevel) * glide.progress.current
      : level;
    colorAtLevel(l, f.uColor.value);
    colorAtLevel(l, u.uBand.value);
    const g = footing.uniforms;
    colorAtLevel(l, g.uColor.value);
    const square = SQUARES[Math.round(l)];
    g.uLight.value.copy(square.light);
    g.uDark.value.copy(square.dark);
    g.uShow.value = u.uForm.value * (1 - STEP_BACK * u.uHaze.value);
    // (the pointer on another level opens every other board: no windows then)
    g.uOpen.value = 1 - u.uHaze.value;
    // The nearer level's squares over the farther's, as their boards lie
    if (ground.current)
      ground.current.renderOrder = sheetOrder(
        FRAME.levelY[level],
        camera.position.y,
        LAYER.footing,
      );
    // Held, its motes drift; for a player who asked for less motion it stands
    // still once it is up (a few frames, for what reads it a frame late)
    if (showing && !(still && selected && held.current.since > STILL_MS)) moving = true;
    if (moving) invalidate();
    else {
      if (awake && !hovered && !selected && hover === 0 && hold === 0) setAwake(false);
      if (lit && !showing) setLit(false);
    }
  });

  return (
    <>
      <group userData={ON_FLOOR}>
        <mesh
          ref={ground}
          geometry={footingPlane}
          material={footing}
          position={[0, 0.004, 0]}
          renderOrder={LAYER.footing}
          raycast={noRaycast}
        />
        {awake && (
          <mesh
            geometry={poolPlane}
            material={floorMaterial}
            position={[0, 0.005, 0]}
            renderOrder={LAYER.shadow}
            raycast={noRaycast}
          />
        )}
        {lit && <SelectionLight state={held} top={top} />}
        {forming && <FormRing level={level} progress={ring} />}
      </group>
      <mesh geometry={wholePiece(type)} material={body} />
    </>
  );
};
