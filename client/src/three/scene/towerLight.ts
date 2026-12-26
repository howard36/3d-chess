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
/** The pool's strength under the tower (linear light), how much further than a bare light's it carries, and where it has gone. */
const POOL = 0.18;
const CARRY = 0.045;
const POOL_GONE = [14, 28] as const;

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
export const poolFall = (h: number, d: number) => {
  const e = h / (h * h + d * d);
  return (e * (e + CARRY)) / (1 + CARRY);
};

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
      sum += uLevelLight[i] * e * (e + ${f(CARRY)});
    }
    return sum * ${f(POOL)} * (1.0 - smoothstep(${f(POOL_GONE[0])}, ${f(POOL_GONE[1])}, length(p)));
  }`;

/** The tower's sheen on a giant's glass: how bright, and how tight round the body it lies (a power, by squaring). */
const SHEEN = 0.24;

/**
 * GLSL: `vec3 towerSheen(vec3 p, vec3 view, vec3 n, float up)`, the tower's
 * light on a giant's side at p (its smooth normal n, `up` its height as a
 * share of the giant's): one soft upright highlight where the side turns
 * between the eye and the tower, its colour running smoothly from the lowest
 * level's at the foot to the highest's at the crown.
 */
export const TOWER_SHEEN = /* glsl */ `
  uniform vec3 uLevelLight[5];
  vec3 towerSheen(vec3 p, vec3 view, vec3 n, float up) {
    vec2 mid = normalize(normalize(-p.xz) - normalize(view.xz));
    float s = max(dot(normalize(n.xz + vec2(0.0001)), mid), 0.0);
    s *= s;
    s *= s;
    s *= s;
    float h = clamp(up, 0.0, 1.0);
    vec3 c = mix(mix(uLevelLight[0], uLevelLight[2], smoothstep(0.0, 0.55, h)),
      uLevelLight[4], smoothstep(0.4, 1.0, h));
    return c * (s * smoothstep(0.06, 0.32, h) * (1.0 - 0.75 * smoothstep(0.45, 1.05, h)) * ${f(SHEEN)});
  }`;
