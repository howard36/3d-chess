import { Color } from 'three';
import { FRAME, GROUND_Y, LEVEL_EDGE_COLORS, MARGIN } from './palette';

// The tower's light on the wet black stone it floats over, for the ground's
// shader (stage.tsx) in the parts near enough to show it.
//
// - The mirror: the eye's ray bounces off the stone and up through the five
//   level planes; at each, how far it passes from that level's square of
//   light says how much of its edge (a thin bright line) and of its glass (a
//   faint fill) comes back. A rough stone scatters the ray, so the line
//   blurs with the distance it travels to its level, and more along the
//   view than across it (a grazing ray's hit slides far for a small tilt):
//   the long upright streaks of lights on a wet road. The line keeps its
//   light as it widens, and has a long tail, as a real rough surface's.
// - The pool: the light the five squares throw down on the stone, each
//   falling off with its height, so the rose of level A lies closest in and
//   the higher levels' violet and blue further out.
//
// Five levels, five steps, no texture. The stone's own relief (its slabs'
// tilt, ripples and damp patches: court.tsx) comes in through the normal and
// the roughness.

/** Half the side of a level's square of light. */
const HALF = FRAME.half + MARGIN;
/** How high each level hangs over the stone. */
export const LEVEL_HEIGHTS = FRAME.levelY.map((y) => y - GROUND_Y);

/**
 * The mirror's levels: the edge's light times its width, its glass's share
 * of it, how fine an edge comes back at the least, and how high the levels
 * stand in it, as a share of their height. Less than one, on purpose: the
 * tower floats so high over the stone that a true mirror image would hang
 * below the frame in the views the game is played from, so the stone gives
 * it back drawn up toward its foot, where the player sees it.
 */
const MIRROR = { edge: 0.12, glass: 0.035, sharpest: 0.075, stand: 0.33 } as const;
/** The pool's strength under the tower (linear light). */
const POOL = 0.18;

/**
 * How wide (world units, on the level's plane) a level's edge comes back
 * from a stone of slope `rough`, for a reflected ray that climbs `ry` over a
 * travel of `t` and runs `along` (its share of direction) across that edge.
 */
export const mirrorBlur = (rough: number, t: number, along: number, ry: number) =>
  MIRROR.sharpest + rough * t * Math.sqrt(1 + (along / ry) ** 2);

/** How far a line's tail is drawn out past its square, as a share of its fall inside it. */
const OUT = 0.24;

/**
 * The light a line returns `k` blurs outside its middle (under 0: inside
 * its square): a core and a long tail, drawn out outside the square so the
 * picture melts into the pool of light round it rather than starting at a line.
 */
export const mirrorLobe = (k: number) => {
  const g = 1 / (1 + k * k);
  const o = Math.max(k, 0) * OUT + Math.min(k, 0);
  return g * g * 0.7 + 0.3 / (1 + o * o);
};

/** The pool's light from a level `h` up, `d` out from under its square (1 right under a level at height 1). */
export const poolFall = (h: number, d: number) => (h / (h * h + d * d)) ** 2;

const f = (x: number) => (Number.isInteger(x) ? x.toFixed(1) : String(+x.toPrecision(6)));

const LIGHTS = LEVEL_EDGE_COLORS.map((c) => new Color(c));
/**
 * The levels' light, A to E (linear, three numbers a level), as much of each
 * as has been built (setTowerLight): the garden's materials share it.
 */
export const towerLight = { value: new Float32Array(LIGHTS.flatMap((c) => c.toArray())) };

/** Sets each level's light by how far it is built (0 to 1), as the frame is drawn. */
export const setTowerLight = (built: (level: number) => number) =>
  LIGHTS.forEach((c, z) => {
    const by = built(z);
    towerLight.value.set([c.r * by, c.g * by, c.b * by], z * 3);
  });

const GAP = FRAME.levelY[1] - FRAME.levelY[0];
const height = (share: number) => `(${f(LEVEL_HEIGHTS[0] * share)} + ${f(GAP * share)} * float(i))`;

/**
 * GLSL: `vec3 towerMirror(vec2 p, vec3 rd, float rough)`, the tower as the
 * stone at p gives it back along the reflected ray rd (unit, up).
 */
export const TOWER_MIRROR = /* glsl */ `
  uniform vec3 uLevelLight[5];
  vec3 towerMirror(vec2 p, vec3 rd, float rough) {
    vec3 sum = vec3(0.0);
    float ry = max(rd.y, 0.03);
    vec2 slide = abs(rd.xz) / ry;
    for (int i = 0; i < 5; i++) {
      float t = ${height(MIRROR.stand)} / ry;
      vec2 q = abs(p + rd.xz * t) - ${f(HALF)};
      float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
      float along = q.x > q.y ? slide.x : slide.y;
      float s = ${f(MIRROR.sharpest)} + rough * t * sqrt(1.0 + along * along);
      float k = d / s;
      float g = 1.0 / (1.0 + k * k);
      float o = max(k, 0.0) * ${f(OUT)} + min(k, 0.0);
      float line = (g * g * 0.7 + 0.3 / (1.0 + o * o)) * ${f(MIRROR.edge)} / s;
      float glass = ${f(MIRROR.glass)} * (0.5 - 0.5 * k / sqrt(1.0 + k * k));
      sum += uLevelLight[i] * (line + glass);
    }
    return sum;
  }`;

/** GLSL for the ground's vertex shader: `vec3 towerPool(vec2 p)`, the tower's light falling on the stone at p. */
export const TOWER_POOL = /* glsl */ `
  uniform vec3 uLevelLight[5];
  vec3 towerPool(vec2 p) {
    vec3 sum = vec3(0.0);
    vec2 o = max(abs(p) - ${f(HALF)}, 0.0);
    float d2 = dot(o, o);
    for (int i = 0; i < 5; i++) {
      float h = ${height(1)};
      float e = h / (h * h + d2);
      sum += uLevelLight[i] * e * e;
    }
    return sum * ${f(POOL)};
  }`;

/** How wide a level's bar of light lies across a giant's glass: up the ray's miss of the tower's axis, and round it (world units). */
const SEEN = { tall: 0.55, wide: 13, light: 0.6 } as const;

/**
 * GLSL: `vec3 towerSeen(vec3 p, vec3 rd)`, the tower as a giant's polished
 * side at p gives it back along the reflected ray rd: where the ray passes
 * nearest the tower's axis, how near it comes and at which level's height.
 */
export const TOWER_SEEN = /* glsl */ `
  uniform vec3 uLevelLight[5];
  vec3 towerSeen(vec3 p, vec3 rd) {
    float along = max(dot(rd.xz, rd.xz), 0.0001);
    float t = -dot(p.xz, rd.xz) / along;
    if (t <= 0.0) return vec3(0.0);
    vec2 miss = p.xz + rd.xz * t;
    float beside = dot(miss, miss) / ${f(SEEN.wide ** 2)};
    float y = (p.y + rd.y * t - ${f(FRAME.levelY[0])}) / ${f(FRAME.levelY[1] - FRAME.levelY[0])};
    vec3 sum = vec3(0.0);
    for (int i = 0; i < 5; i++) {
      float k = (y - float(i)) / ${f(SEEN.tall)};
      float g = 1.0 / (1.0 + k * k);
      sum += uLevelLight[i] * g * g;
    }
    float side = 1.0 / (1.0 + beside * beside);
    return sum * side * ${f(SEEN.light)};
  }`;
