import {
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  RepeatWrapping,
  RGBAFormat,
  UnsignedByteType,
} from 'three';
import { shared } from './dispose';

// The stone the armies are cut from, close up: one small tile, worked out on
// the CPU the first time a piece is drawn (a few milliseconds), that holds in
// each texel
//
//   r, g  the slope of its surface along u and v (a hand-polished face is
//         never quite flat), 0.5 level;
//   b     how rough it is there, 0.5 its material's own;
//   a     the veins of the marble, 0 plain stone, 1 the heart of a vein.
//
// It is read once, by where a point lies in the piece (GRAIN_U and GRAIN_V,
// two skew directions: a flat projection straight through the solid), so a
// vein runs through a piece as a sheet runs through a block of marble, with
// no seam anywhere. The tile repeats, and its levels average it out before
// it could shimmer on a small piece.

/** The tile's side, in texels and in piece units. */
const SIZE = 128;
export const GRAIN_TILE = 0.62;

/** Whole numbers from 0 to 1, the same every time. */
const hash = (x: number, y: number, seed: number) => {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1274126177)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

/** Smooth noise that repeats every `cells` cells (u, v from 0 to 1 across the tile). */
const lattice = (cells: number, seed: number) => {
  const at = new Float32Array(cells * cells);
  for (let j = 0; j < cells; j++)
    for (let i = 0; i < cells; i++) at[j * cells + i] = hash(i, j, seed);
  return (u: number, v: number) => {
    const x = (u - Math.floor(u)) * cells;
    const y = (v - Math.floor(v)) * cells;
    const i = Math.floor(x) % cells;
    const j = Math.floor(y) % cells;
    const i1 = (i + 1) % cells;
    const j1 = (j + 1) % cells;
    let s = x - Math.floor(x);
    let t = y - Math.floor(y);
    s = s * s * (3 - 2 * s);
    t = t * t * (3 - 2 * t);
    const a = at[j * cells + i] * (1 - s) + at[j * cells + i1] * s;
    const b = at[j1 * cells + i] * (1 - s) + at[j1 * cells + i1] * s;
    return a * (1 - t) + b * t;
  };
};

/** How far a phase is from the nearest vein, which lies wherever it passes a half. */
const fromVein = (phase: number) => Math.abs(phase - Math.floor(phase) - 0.5);

const rise = (from: number, to: number, x: number) => {
  const t = Math.min(Math.max((x - from) / (to - from), 0), 1);
  return t * t * (3 - 2 * t);
};

/** The tile's texels (RGBA, 0 to 255). */
export const grainTexels = (): Uint8Array => {
  const n = SIZE;
  const broad = lattice(3, 1);
  const depth = lattice(4, 7);
  const warp = lattice(4, 2);
  const fold = lattice(5, 3);
  const fine = lattice(9, 4);
  const polish = lattice(16, 5);
  const grit = lattice(48, 6);
  const height = new Float32Array(n * n);
  const vein = new Float32Array(n * n);
  const rough = new Float32Array(n * n);
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const u = i / n;
      const v = j / n;
      const k = j * n + i;
      // The veins are cracks that ran through the block and filled: two
      // slanting families of them, wandering but never turning back on
      // themselves (the noise bends a phase that only climbs across the
      // tile: the middle of a noise itself is a contour, and closes into
      // loops). Each swells and thins as it goes, and sinks out of sight
      // for a stretch
      const bend = 0.62 * (broad(u, v) - 0.5) + 0.3 * (warp(u, v) - 0.5);
      const ragged = 0.12 * (fine(u, v) - 0.5);
      const main = fromVein(2 * u + v + bend + ragged);
      const branch = fromVein(u - 3 * v + 0.3 + 0.6 * (fold(u, v) - 0.5) - ragged);
      const swell = depth(u, v);
      const width = 0.008 + 0.046 * swell * swell;
      const shown = rise(0.2, 0.55, warp(u + 0.5, v));
      const hair = rise(0.4, 0.75, depth(v + 0.5, u));
      vein[k] =
        shown * (Math.exp(-main / width) + 0.35 * swell * Math.exp(-main / 0.16)) +
        0.6 * hair * Math.exp(-branch / 0.018);
      height[k] = 0.6 * polish(u, v) + 0.12 * grit(u, v);
      rough[k] = 0.65 * polish(v + 0.3, u) + 0.35 * grit(v, u + 0.7);
    }
  const out = new Uint8Array(n * n * 4);
  const byte = (x: number) => Math.min(255, Math.max(0, Math.round(x * 255)));
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const k = j * n + i;
      const du = height[j * n + ((i + 1) % n)] - height[j * n + ((i + n - 1) % n)];
      const dv = height[((j + 1) % n) * n + i] - height[((j + n - 1) % n) * n + i];
      out[k * 4] = byte(0.5 + du * 4);
      out[k * 4 + 1] = byte(0.5 + dv * 4);
      out[k * 4 + 2] = byte(rough[k]);
      out[k * 4 + 3] = byte(Math.min(1, vein[k]));
    }
  return out;
};

let map: DataTexture | null = null;
/** The stone's tile, made once and shared by every piece (never disposed). */
export const grainMap = (): DataTexture => {
  if (map) return map;
  map = shared(new DataTexture(grainTexels(), SIZE, SIZE, RGBAFormat, UnsignedByteType));
  map.wrapS = map.wrapT = RepeatWrapping;
  map.magFilter = LinearFilter;
  map.minFilter = LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.needsUpdate = true;
  return map;
};
