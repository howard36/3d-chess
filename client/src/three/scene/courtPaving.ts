import {
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  RepeatWrapping,
  RGBAFormat,
  UnsignedByteType,
} from 'three';
import { rng } from './textures';
import { shared } from './dispose';

// The paving of the colossal board: a palace court's floor, square slabs
// with their corners cut and a small dark diamond let in where four meet,
// four slabs to a square of the board each way, so its joints run on into
// the board's own lines. It is worked out once, here, as one tile of a
// texture the size of a square, and read once a pixel by the ground's shader
// (stage.tsx): the texture's mipmaps are what makes it fade smoothly into
// plain stone with distance, with no shimmer and no moire, and one read
// is cheaper than working out a slab's tilt and ripples in the shader.
//
// Its four numbers: the stone's slope across x and z (each slab laid a hair
// off level, its face worn into shallow hollows, its edges rounded down into
// the joints), its tone (each slab's own, clouded, the joints dark) and its
// gloss (worn smooth in the hollows, less at the edges, none in a joint).

/** The tile's side: one square of the colossal board (world units), and its slabs across. */
export const PAVING_TILE = 8;
export const SLABS_ACROSS = 4;
/** Texels along the tile's side. */
const SIZE = 256;
/** How far the diamond at the slabs' corners reaches along each joint (half-slabs). */
const DIAMOND = 0.2;
/** Half a joint's width, and how far in from it the edge is worn round (world units). */
const JOINT = 0.032;
const WORN = 0.075;
/** The steepest slope the texture holds, either way (a byte's range). */
export const PAVING_SLOPE = 0.3;
/** The steepest an edge falls, and the most a slab leans. */
const BEVEL = 0.24;
const LEAN = 0.022;

/** Smooth noise over a square of texels, `n` cells across, closing up at its sides, added into `out` by `gain`. */
export const addNoise = (out: Float32Array, n: number, gain: number, random: () => number) => {
  const size = Math.sqrt(out.length);
  const lattice = Float32Array.from({ length: n * n }, random);
  const cell = new Uint16Array(size);
  const next = new Uint16Array(size);
  const share = new Float32Array(size);
  for (let i = 0; i < size; i++) {
    const at = (i * n) / size;
    cell[i] = Math.floor(at);
    next[i] = (cell[i] + 1) % n;
    const f = at - cell[i];
    share[i] = f * f * (3 - 2 * f);
  }
  for (let j = 0, k = 0; j < size; j++) {
    const a = cell[j] * n;
    const b = next[j] * n;
    const v = share[j];
    for (let i = 0; i < size; i++, k++) {
      const u = share[i];
      const top = lattice[a + cell[i]] * (1 - u) + lattice[a + next[i]] * u;
      const low = lattice[b + cell[i]] * (1 - u) + lattice[b + next[i]] * u;
      out[k] += (top * (1 - v) + low * v - 0.5) * gain;
    }
  }
};

const clamp01 = (x: number) => Math.min(Math.max(x, 0), 1);
const smooth = (x: number, a: number, b: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** The tile's texels (RGBA bytes: slope x, slope z, tone, gloss), row by row along z. */
export const pavingTexels = () => {
  const random = rng(2718);
  const clouds = new Float32Array(SIZE * SIZE);
  addNoise(clouds, 5, 0.9, random);
  addNoise(clouds, 11, 0.55, random);
  addNoise(clouds, 27, 0.32, random);
  const grain = new Float32Array(SIZE * SIZE);
  addNoise(grain, 61, 0.6, random);
  addNoise(grain, 149, 0.55, random);

  // Each slab its own tone and lean, and each diamond's
  const slabs = Array.from({ length: SLABS_ACROSS ** 2 }, () => ({
    tone: 0.6 + (random() - 0.5) * 0.42,
    x: (random() - 0.5) * 2 * LEAN,
    z: (random() - 0.5) * 2 * LEAN,
  }));
  const side = PAVING_TILE / SLABS_ACROSS;
  const half = side / 2;
  const texel = PAVING_TILE / SIZE;
  const data = new Uint8Array(SIZE * SIZE * 4);
  for (let j = 0, k = 0; j < SIZE; j++) {
    const z = (j + 0.5) * texel;
    const row = Math.floor(z / side);
    const lz = z - (row + 0.5) * side;
    const down = j === 0 ? SIZE * (SIZE - 1) : -SIZE;
    const up = j === SIZE - 1 ? -SIZE * (SIZE - 1) : SIZE;
    for (let i = 0; i < SIZE; i++, k++) {
      const x = (i + 0.5) * texel;
      const col = Math.floor(x / side);
      const lx = x - (col + 0.5) * side;
      const sx = lx < 0 ? -1 : 1;
      const sz = lz < 0 ? -1 : 1;
      // How far in from the slab's sides, and from the cut across its corner
      const ex = half - Math.abs(lx);
      const ez = half - Math.abs(lz);
      const cut = (ex + ez - DIAMOND * side) * Math.SQRT1_2;
      const diamond = cut < 0;
      const worn = grain[k] * 0.018 + clouds[k] * 0.008;
      let edge = diamond ? -cut : Math.min(ex, ez, cut);
      // The way down into the nearest joint
      const [nx, nz] = diamond
        ? [-sx * Math.SQRT1_2, -sz * Math.SQRT1_2]
        : edge === cut
          ? [sx * Math.SQRT1_2, sz * Math.SQRT1_2]
          : edge === ex
            ? [sx, 0]
            : [0, sz];
      edge += worn;
      const stone = smooth(edge, JOINT * 0.5, JOINT * 1.7);
      const round = 1 - smooth(edge, JOINT, JOINT + WORN);
      const slab = slabs[row * SLABS_ACROSS + col];
      const right = i === SIZE - 1 ? 1 - SIZE : 1;
      const left = i === 0 ? SIZE - 1 : -1;
      // Its face worn into shallow hollows, and pitted by the weather
      const hollowX =
        (clouds[k + right] - clouds[k + left]) * 0.75 + (grain[k + right] - grain[k + left]) * 0.05;
      const hollowZ =
        (clouds[k + up] - clouds[k + down]) * 0.75 + (grain[k + up] - grain[k + down]) * 0.05;
      const slopeX = (diamond ? 0 : slab.x) - hollowX - nx * round * BEVEL * stone;
      const slopeZ = (diamond ? 0 : slab.z) - hollowZ - nz * round * BEVEL * stone;
      const tone = diamond
        ? 0.3 + clouds[k] * 0.1
        : slab.tone + clouds[k] * 0.42 + grain[k] * 0.2 + round * 0.12;
      const gloss = diamond
        ? 0.92
        : 0.14 + 0.86 * clamp01(0.52 - clouds[k] * 1.25 - round * 0.12 - grain[k] * 0.12);
      const at = k * 4;
      data[at] = Math.round(clamp01(0.5 + (slopeX / PAVING_SLOPE) * 0.5) * 255);
      data[at + 1] = Math.round(clamp01(0.5 + (slopeZ / PAVING_SLOPE) * 0.5) * 255);
      data[at + 2] = Math.round(clamp01(tone * (0.12 + 0.88 * stone)) * 255);
      data[at + 3] = Math.round(clamp01(gloss * (0.1 + 0.9 * stone)) * 255);
    }
  }
  return { data, size: SIZE };
};

let map: DataTexture | null = null;
/** The paving as a texture, worked out once for the page (every canvas's ground reads it). */
export const pavingMap = (): DataTexture => {
  if (map) return map;
  const { data, size } = pavingTexels();
  map = shared(new DataTexture(data, size, size, RGBAFormat, UnsignedByteType));
  map.wrapS = RepeatWrapping;
  map.wrapT = RepeatWrapping;
  map.magFilter = LinearFilter;
  map.minFilter = LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  // Along a low view the mipmaps alone would blur the joints away too near
  map.anisotropy = 4;
  map.needsUpdate = true;
  return map;
};

/** The paving's tone and gloss on average. */
export const PAVING_MEAN = { tone: 0.6, gloss: 0.45 } as const;

/** How much of the paving shows: a murmur, so its joints never read as a second grid round the board. */
const PAVING_SHOWN = 0.55;

/**
 * GLSL: `vec4 pavingAt(vec2 p, float lit)`, the paving at a point of the
 * plain (in the garden's frame, before it turns for Black): its slope across
 * x and z, its tone and its gloss, smoothed toward plain stone as `lit`
 * falls to 0, so no joint shows through the tower's glass.
 */
export const PAVING_GLSL = /* glsl */ `
  uniform sampler2D uPaving;
  vec4 pavingAt(vec2 p, float lit) {
    vec4 t = texture2D(uPaving, p * ${(1 / PAVING_TILE).toFixed(4)});
    t.xy = (t.xy - 0.50196) * ${(PAVING_SLOPE * 2).toFixed(3)};
    return mix(vec4(0.0, 0.0, ${PAVING_MEAN.tone.toFixed(2)}, ${PAVING_MEAN.gloss.toFixed(2)}), t, ${PAVING_SHOWN} * lit);
  }`;
