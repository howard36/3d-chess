// The night sky's colour in a direction from the sky sphere's centre, as
// GLSL `vec3 skyColorShaded(vec3 d, float shade)`: one chunk shared by the
// Sky (stage.tsx), which draws it, and the ground's veil (stage.tsx), which
// thickens the far plain into exactly what the sky shows behind it, so the
// plain meets the sky with no step. `shade` is the tower's shade where the
// sky is drawn (mask.ts). It needs the uniforms uTop, uHorizon, uBottom and
// uMist, and uAir with shadeUniforms() (skyAirUniforms, skyDetail.tsx).
//
// The sky is one long gradient, blue-black overhead to slate at the horizon,
// with moonlit air in it: a haze lying along the horizon, dense and low with
// a deeper, thinner one over it, rounded at the horizon itself so there is
// no crease; a breath of violet airglow higher up; and the glow of a low
// moon on one side of the world (MOON; the Sky draws its disc, SKY_CLOUDS),
// which the haze gathers and the hills stand dark against. No bank or band has an
// edge: every part fades over many degrees. All of the air is added light,
// so all of it sinks into the tower's shade.

const DEG = Math.PI / 180;

/**
 * Where the moon stands (degrees): at the height of the camera's own eye,
 * just over the far hills (the plain's rim lies about a degree lower from the
 * opening's height, whose view shows little above the horizon), left of the
 * tower in white's opening view (WHITE_LOOK, horizonSkyline.ts) and the same
 * in Black's, as the sky does not turn: clear of the turn pill on a wide
 * window, and near enough the tower to stand in a phone's narrow one. Its glow
 * backs the ruined arcade, and the hills dip under it (horizonSkyline.ts).
 */
export const MOON = { azimuth: 204.4, elevation: 0.05 } as const;

/** The moon's own disc: its radius (degrees), and how soft its edge is (a share of it). */
const DISC = { radius: 0.92, soft: 0.08 } as const;

/** The unit vector toward the moon. */
export const moonDirection = (): [number, number, number] => {
  const e = MOON.elevation * DEG;
  const a = MOON.azimuth * DEG;
  return [Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)];
};

const vec3 = (v: readonly number[]) => `vec3(${v.map((x) => x.toFixed(6)).join(', ')})`;

/**
 * GLSL: `float moonGlow(vec3 d)`, the moon's light scattered in the air
 * toward a direction: a wide glow and a small brighter heart. Rational falls
 * (1 - cos, no power or exponential), so it has no edge at any distance.
 */
const MOON_DIR = `
  #define MOON_DIR ${vec3(moonDirection())}`;
export const MOON_GLOW = /* glsl */ `
  ${MOON_DIR}
  float moonGlow(vec3 d) {
    float away = 1.0 - dot(d, MOON_DIR);
    float wide = 1.0 / (1.0 + away * 34.0);
    float heart = 1.0 / (1.0 + away * 520.0);
    return wide * wide * 0.6 + heart * heart * 0.55;
  }`;

const [MOON_X, , MOON_Z] = moonDirection();
const ACROSS = Math.hypot(MOON_X, MOON_Z);

/** GLSL: the way to the moon across the plain, a unit vec2 (x, z). */
export const MOON_WAY = `
  #define MOON_WAY vec2(${(MOON_X / ACROSS).toFixed(6)}, ${(MOON_Z / ACROSS).toFixed(6)})`;

/**
 * GLSL: `float moonPath(vec3 view)`, the moon's light lying on the wet plain
 * along the eye's ray: a long path toward it, narrow across and drawn out
 * along the view, fading where the eye looks steeply down.
 */
export const MOON_PATH = /* glsl */ `
  ${MOON_WAY}
  float moonPath(vec3 view) {
    float away = 1.0 - dot(view.xz, MOON_WAY) * inversesqrt(max(dot(view.xz, view.xz), 0.00001));
    float down = max(-view.y, 0.0);
    // Wider the nearer, as the ripples spread it
    float across = 1.0 / (1.0 + away * 1500.0 / (1.0 + down * 14.0));
    return across * across * exp(-down * 4.6);
  }`;

/**
 * GLSL: `float moonGlint(vec3 view, vec2 slope, float gloss)`, the moon
 * caught by the wet stone where it slopes by `slope` (x, z): a broad sheen
 * on its rough face, the brighter the nearer the eye's ray bounces to the
 * moon, and a tight glint on what is wet or worn round toward it.
 */
export const MOON_GLINT = /* glsl */ `
  ${MOON_DIR}
  float moonGlint(vec3 view, vec2 slope, float gloss) {
    vec3 n = vec3(-slope.x, 1.0, -slope.y);
    n *= inversesqrt(dot(n, n));
    float m = max(1.0 - dot(reflect(view, n), MOON_DIR), 0.0);
    float broad = 1.0 / (1.0 + m * 9.0);
    float tight = 1.0 / (1.0 + m * 150.0);
    return broad * broad * (0.12 + 1.5 * gloss * gloss) + tight * tight * gloss * 3.0;
  }`;

export const SKY_COLOR = /* glsl */ `
  uniform vec3 uTop;
  uniform vec3 uHorizon;
  uniform vec3 uBottom;
  uniform vec3 uMist;
  uniform vec3 uAir;
  ${MOON_GLOW}
  vec3 skyColorShaded(vec3 d, float shade) {
    float h = d.y;
    vec3 c = h > 0.0
      ? mix(uTop, uHorizon, exp(-h * 4.2))
      : mix(uBottom, uHorizon, exp(h * 6.0));
    // Whole waves round the horizon, so everything closes up behind: broad
    // and slow, a swell of the haze and never a stripe
    float az = atan(d.x, d.z);
    float swell = 1.0 + 0.2 * sin(az * 2.0 + h * 4.0 + 0.4) + 0.12 * sin(az * 5.0 - h * 7.0 + 2.2);
    // Its height above the horizon, rounded there: no crease
    float low = sqrt(h * h + 0.0007);
    vec3 add = uMist * (exp(-low / 0.055) * 0.044 + exp(-low / 0.2) * 0.024) * swell;
    float arch = (h - 0.24) / 0.2;
    add += uAir * exp(-arch * arch) * 0.011 * swell;
    add += uMist * moonGlow(d) * exp(-low / 0.24) * 0.42;
    return c + add * (1.0 - 0.9 * shade);
  }`;

/**
 * GLSL (after SKY_COLOR): `vec3 skyClouds(vec3 d)`, long thin veils of cloud
 * over the far sky, seen where the moon and the horizon's haze light them.
 * The Sky draws them alone: they are nothing at all under 1.5° up, so the
 * plain's veil, which stops at the horizon, needs none.
 */
export const SKY_CLOUDS = /* glsl */ `
  uniform float uDim;
  float cloudHash(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }
  // Smooth noise, a whole number of cells (round) round the horizon
  float cloudNoise(vec2 p, float round) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    vec2 x = mod(vec2(i.x, i.x + 1.0), round);
    return mix(
      mix(cloudHash(vec2(x.x, i.y)), cloudHash(vec2(x.y, i.y)), f.x),
      mix(cloudHash(vec2(x.x, i.y + 1.0)), cloudHash(vec2(x.y, i.y + 1.0)), f.x),
      f.y);
  }
  vec3 skyClouds(vec3 d) {
    // The moon behind them: a crisp disc a little darker toward its
    // limb, its seas in soft patches
    float off = length(d - MOON_DIR) * ${(180 / Math.PI / DISC.radius).toFixed(4)};
    float disc = 1.0 - smoothstep(${(1 - DISC.soft).toFixed(3)}, 1.0, off);
    if (disc > 0.0) {
      float seas = cloudNoise(vec2(d.x * 1.0 + d.y * 0.6, d.y - d.x * 0.6) * 118.0 + 6.3, 512.0) * 0.6 + cloudNoise(vec2(d.x * 0.4 - d.y, d.x + d.y * 0.4) * 246.0 + 9.0, 512.0) * 0.4;
      disc *= (1.0 - 0.4 * smoothstep(0.34, 0.68, seas)) * (1.0 - 0.3 * off * off);
    }
    float h = d.y;
    float span = smoothstep(0.026, 0.11, h) * (1.0 - smoothstep(0.24, 0.52, h));
    float turn = atan(d.x, d.z) * 0.15915494;
    // Leaning a little, so no veil lies level
    float lean = h + 0.05 * sin(turn * 18.849556 + 1.0);
    float n = cloudNoise(vec2(turn * 14.0, lean * 13.0 + 3.0), 14.0) * 0.62
      + cloudNoise(vec2(turn * 37.0, lean * 34.0 + 11.0), 37.0) * 0.38;
    float veil = smoothstep(0.42, 0.86, n) * span;
    return (uMist * (0.02 + moonGlow(d) * 0.5) + uAir * 0.012) * veil
      + vec3(0.4, 0.475, 0.59) * disc * (1.0 - 0.7 * veil)
      // Behind the mist where the garden is quieted, under the lobby's words
      * smoothstep(0.7, 1.0, uDim);
  }`;
