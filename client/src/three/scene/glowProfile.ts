// How the light under a sculpture (sculptureGlow.tsx) falls off with the
// distance from its axis: once for the tests, once as the shader's own GLSL.
// e2e/shaderTwins.spec.ts runs the GLSL and holds the two to the same numbers.

/** How far out the glow reaches, in base radii (the base ring is at 1). */
export const GLOW_REACH = 4;
/** Its soft band just past the base ring: where, how wide, how much brighter. */
const BAND = { at: 1.12, width: 0.32, lift: 0.18 };
/** The light under the base as a share of the band's edge. */
const GLOW_CORE = 0.8;

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};

/** The glow's light at u base radii from the axis, before normalising. */
const rawGlow = (u: number) => {
  const inner = GLOW_CORE + (1 - GLOW_CORE) * smoothstep(0, 1.05, u);
  const s = 1 - smoothstep(1, GLOW_REACH, u);
  const band = BAND.lift * Math.exp(-(((u - BAND.at) / BAND.width) ** 2));
  return (inner + band) * s * s;
};

/** Its brightest (over u from 0 to the reach). */
const PEAK = (() => {
  let m = 0;
  for (let u = 0; u <= GLOW_REACH; u += 0.001) m = Math.max(m, rawGlow(u));
  return m;
})();

/** The glow's light, 0–1, at u base radii from a sculpture's axis (the shader's glow()). */
export const glowProfile = (u: number) => rawGlow(u) / PEAK;

/** A number as GLSL writes a float. */
export const f = (x: number) => (Number.isInteger(x) ? x.toFixed(1) : String(+x.toPrecision(6)));

/** GLSL: `float glow(float u)`, glowProfile. */
export const GLOW_GLSL = /* glsl */ `
  float glow(float u) {
    float inner = ${f(GLOW_CORE)} + ${f(1 - GLOW_CORE)} * smoothstep(0.0, 1.05, u);
    float s = 1.0 - smoothstep(1.0, ${f(GLOW_REACH)}, u);
    float b = (u - ${f(BAND.at)}) / ${f(BAND.width)};
    float band = ${f(BAND.lift)} * exp(-b * b);
    return (inner + band) * s * s * ${f(1 / PEAK)};
  }`;
