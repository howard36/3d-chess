import { toStoredText } from '../pieces/bytes';

// The studio the armies are photographed in: an HDR environment, authored
// here as lights round the piece and worked out offline into the small map
// and the irradiance the glaze reads (environment.studio.ts, written by
// `npm run bake:environment`; environmentData.test.ts fails while it is
// stale). Nothing here ships: the game loads only what it baked.
//
// It rides with the camera (view space: +x right, +y up, +z toward the
// viewer), so both armies look the same from both seats and from above, as
// a set shot by one photographer who walks round it. A studio at night:
//
// - the key, a large warm-white softbox high on the viewer's left, brighter
//   toward its top: the long clean highlight down every stem;
// - a tall, narrow, cool strip behind on the right, and a fainter one behind
//   on the left: the rims that cut a charcoal piece out of the night;
// - a soft panel overhead, a big dim cool fill low on the right;
// - the night: a dim cool horizon under a darker sky, and a dark floor (the
//   level's own light is added by the glaze, which knows its colour).

type V3 = [number, number, number];

const normalize = ([x, y, z]: V3): V3 => {
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
};
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const smooth = (from: number, to: number, v: number) => {
  const t = Math.min(Math.max((v - from) / (to - from), 0), 1);
  return t * t * (3 - 2 * t);
};

/** A rectangular panel of light a unit away, facing the piece. */
interface Panel {
  /** Toward its middle. */
  at: V3;
  /** Half its width and height, as tangents of the angle off its middle. */
  half: [number, number];
  /** How soft its edges are (the same measure). */
  soft: [number, number];
  color: V3;
  power: number;
  /** How much brighter its top edge is than its middle (its bottom, as much dimmer). */
  slope: number;
}

const PANELS: Panel[] = [
  // The key
  {
    at: [-0.66, 0.62, 0.52],
    half: [0.2, 0.66],
    soft: [0.07, 0.14],
    color: [1, 0.965, 0.9],
    power: 15,
    slope: 0.35,
  },
  // The strip behind on the right
  {
    at: [0.86, 0.22, -0.4],
    half: [0.13, 1.15],
    soft: [0.06, 0.3],
    color: [0.8, 0.9, 1],
    power: 10,
    slope: 0.1,
  },
  // Its fainter twin behind on the left
  {
    at: [-0.9, 0.1, -0.55],
    half: [0.1, 0.9],
    soft: [0.07, 0.3],
    color: [0.72, 0.84, 1],
    power: 3.2,
    slope: 0,
  },
  // Overhead
  {
    at: [0.1, 1, -0.15],
    half: [0.5, 0.42],
    soft: [0.45, 0.36],
    color: [0.95, 0.97, 1],
    power: 1.15,
    slope: 0,
  },
  // The fill
  {
    at: [0.72, -0.02, 0.7],
    half: [0.45, 0.4],
    soft: [0.4, 0.4],
    color: [0.72, 0.82, 1],
    power: 0.55,
    slope: 0,
  },
];

const FRAMES = PANELS.map((p) => {
  const n = normalize(p.at);
  const right = normalize(cross([0, 1, 0], n));
  return { ...p, n, right, up: cross(n, right) };
});

const mixInto = (out: V3, c: V3, k: number) => {
  out[0] += c[0] * k;
  out[1] += c[1] * k;
  out[2] += c[2] * k;
};

/** The studio's light from a direction (view space, unit length), linear. */
export const studioLight = (d: V3): V3 => {
  const up = d[1];
  // The night: a dim cool horizon, a darker sky over it, a dark floor
  const out: V3 = [0, 0, 0];
  mixInto(out, [0.055, 0.065, 0.09], up > 0 ? 1 - 0.45 * smooth(0, 0.9, up) : 0);
  mixInto(out, [0.055, 0.065, 0.09], up <= 0 ? 1 - 0.75 * smooth(0, 0.6, -up) : 0);
  mixInto(out, [0.1, 0.125, 0.17], Math.exp(-((up / 0.16) ** 2)));
  for (const p of FRAMES) {
    const w = dot(d, p.n);
    if (w <= 0.02) continue;
    const u = dot(d, p.right) / w;
    const v = dot(d, p.up) / w;
    const a =
      (1 - smooth(p.half[0] - p.soft[0], p.half[0] + p.soft[0], Math.abs(u))) *
      (1 - smooth(p.half[1] - p.soft[1], p.half[1] + p.soft[1], Math.abs(v)));
    if (a > 0) mixInto(out, p.color, p.power * a * (1 + p.slope * (v / p.half[1])));
  }
  // Nothing at the very bottom, where the map folds
  const fold = 1 - smooth(0.8, 0.98, -up);
  return [out[0] * fold, out[1] * fold, out[2] * fold];
};

// --- The map ------------------------------------------------------------------------------

/** The map's side; each level down halves it. */
export const STUDIO_SIZE = 64;
/** Its levels: the light as mirrors of rising roughness (0 to 1 in even steps) give it back. */
export const STUDIO_LEVELS = 5;

/** The direction a point (0 to 1 each way) of the octahedral map stands for: +y in its middle, -y at its corners. */
export const octaDirection = (u: number, v: number): V3 => {
  let x = u * 2 - 1;
  let z = v * 2 - 1;
  const y = 1 - Math.abs(x) - Math.abs(z);
  if (y < 0) {
    const fx = (1 - Math.abs(z)) * (x >= 0 ? 1 : -1);
    z = (1 - Math.abs(x)) * (z >= 0 ? 1 : -1);
    x = fx;
  }
  return normalize([x, y, z]);
};

/** Van der Corput's sequence, base 2. */
const radical = (i: number) => {
  let r = 0;
  let f = 0.5;
  for (let n = i; n > 0; n >>= 1, f /= 2) if (n & 1) r += f;
  return r;
};

/** What a surface of `roughness` (perceptual) facing `n` gives back, the light spread by GGX's lobe, seen square on. */
const prefiltered = (n: V3, roughness: number, samples: number): V3 => {
  const alpha = roughness * roughness;
  const t = normalize(cross(Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], n));
  const b = cross(n, t);
  const out: V3 = [0, 0, 0];
  let total = 0;
  for (let i = 0; i < samples; i++) {
    const phi = 2 * Math.PI * ((i + 0.5) / samples);
    const e = radical(i + 1);
    const c = Math.sqrt((1 - e) / (1 + (alpha * alpha - 1) * e));
    const s = Math.sqrt(Math.max(1 - c * c, 0));
    // The light's way for the half vector (the eye square on the surface)
    const l = 2 * c * c - 1;
    if (l <= 0) continue;
    const x = 2 * c * s * Math.cos(phi);
    const y = 2 * c * s * Math.sin(phi);
    const d: V3 = [
      t[0] * x + b[0] * y + n[0] * l,
      t[1] * x + b[1] * y + n[1] * l,
      t[2] * x + b[2] * y + n[2] * l,
    ];
    mixInto(out, studioLight(d), l);
    total += l;
  }
  return [out[0] / total, out[1] / total, out[2] / total];
};

/** Shared-exponent bits (RGB9E5: nine bits a channel, one exponent), as WebGL reads UNSIGNED_INT_5_9_9_9_REV. */
export const rgb9e5 = ([r, g, b]: V3): number => {
  const peak = Math.max(r, g, b, 1e-9);
  let e = Math.max(-16, Math.floor(Math.log2(peak))) + 1 + 15;
  let scale = 2 ** (e - 15 - 9);
  if (Math.floor(peak / scale + 0.5) === 512) {
    e++;
    scale *= 2;
  }
  const m = (c: number) => Math.min(Math.floor(Math.max(c, 0) / scale + 0.5), 511);
  return ((e << 27) | (m(b) << 18) | (m(g) << 9) | m(r)) >>> 0;
};

/** The map's levels, each `size`² texels of RGB9E5, packed one after the other. */
const bakeMap = (): Uint32Array => {
  const out: number[] = [];
  for (let level = 0; level < STUDIO_LEVELS; level++) {
    const size = STUDIO_SIZE >> level;
    const roughness = level / (STUDIO_LEVELS - 1);
    for (let j = 0; j < size; j++)
      for (let i = 0; i < size; i++) {
        if (level > 0) {
          const n = octaDirection((i + 0.5) / size, (j + 0.5) / size);
          out.push(rgb9e5(prefiltered(n, roughness, 512)));
          continue;
        }
        // A mirror: the light itself, averaged over the texel
        const c: V3 = [0, 0, 0];
        for (let k = 0; k < 16; k++) {
          const u = (i + ((k % 4) + 0.5) / 4) / size;
          const v = (j + ((k >> 2) + 0.5) / 4) / size;
          mixInto(c, studioLight(octaDirection(u, v)), 1 / 16);
        }
        out.push(rgb9e5(c));
      }
  }
  return Uint32Array.from(out);
};

/**
 * The light a matt surface gathers from the studio, over pi, as spherical
 * harmonics to the second order: nine colours, for 1, y, z, x, xy, yz,
 * 3z² - 1, xz and x² - y² of the normal (STUDIO_IRRADIANCE in environment.studio.ts).
 */
const bakeIrradiance = (): V3[] => {
  const basis = ([x, y, z]: V3) => [
    0.282095,
    0.488603 * y,
    0.488603 * z,
    0.488603 * x,
    1.092548 * x * y,
    1.092548 * y * z,
    0.315392 * (3 * z * z - 1),
    1.092548 * x * z,
    0.546274 * (x * x - y * y),
  ];
  const sums = Array.from({ length: 9 }, (): V3 => [0, 0, 0]);
  const rows = 128;
  const cols = 256;
  for (let j = 0; j < rows; j++) {
    const y = 1 - ((j + 0.5) / rows) * 2;
    const r = Math.sqrt(1 - y * y);
    for (let i = 0; i < cols; i++) {
      const a = ((i + 0.5) / cols) * Math.PI * 2;
      const d: V3 = [r * Math.cos(a), y, r * Math.sin(a)];
      const light = studioLight(d);
      basis(d).forEach((b, k) => mixInto(sums[k], light, (b * 4 * Math.PI) / (rows * cols)));
    }
  }
  // The cosine lobe's share of each band (over pi), and the basis' own constant
  const lobe = [1, 2 / 3, 2 / 3, 2 / 3, 1 / 4, 1 / 4, 1 / 4, 1 / 4, 1 / 4];
  const constant = [
    0.282095, 0.488603, 0.488603, 0.488603, 1.092548, 1.092548, 0.315392, 1.092548, 0.546274,
  ];
  return sums.map(
    (s, k) => s.map((v) => Number((v * lobe[k] * constant[k]).toFixed(4))) as unknown as V3,
  );
};

/** What environment.studio.ts holds. */
export const bakeStudio = () => ({
  irradiance: bakeIrradiance(),
  base64: toStoredText(new Uint8Array(bakeMap().buffer)),
});
