// The post pipeline's shaders (pipeline.ts): full-screen passes over the
// scene's HDR picture. The scene is drawn as the display would show it
// (sRGB-encoded, so its see-through layers blend as they were painted to),
// in half floats, so light can go past the display's white. The passes work
// on light, taken as the square of what is shown: within a few hundredths of
// sRGB's own curve, and unlike it a square root gives the picture back
// exactly, and neither needs a power, which software works out slowly.

/** Bloom's taps, off a texel's middle in texels of what they read (reach.ts works out from them how far a change shows). */
export const TAPS = {
  bright: 1,
  down: 1,
  // A tent as wide (in variance) as the dual filter's eight taps, from four
  up: 0.577,
};

/** A full-screen triangle's vertex shader; `vUv` runs 0 to 1 over the view. */
export const SCREEN_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = position.xy * 0.5 + 0.5;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }`;

/** Light under this is shown as it is; over it, it rolls off toward white. */
const SHOULDER = 0.68;
const ROOM = 1 - SHOULDER;

/**
 * What a shader cannot work out (a normal of no length at a covered edge) is
 * no light, and never spreads through the bloom.
 */
const SANE = /* glsl */ `
  vec3 sane(vec3 c) {
    return c.r + c.g + c.b < 1e4 ? max(c, 0.0) : vec3(0.0);
  }`;

/**
 * The average of a board at rest (BLEND_FRAGMENT) is kept as it will be shown:
 * its light already rolled off by the shoulder, or a hot edge would outweigh
 * the dark beside it in every pixel they share, and step like a stair. Read
 * back (a pass with PACKED defined, a program apart: software works out both
 * sides of a branch), the shoulder is undone.
 */
const UNPACK = /* glsl */ `
  vec3 unpack(vec3 c) {
    c *= c;
  #ifdef PACKED
    float shown = max(c.r, max(c.g, c.b));
    if (shown > ${SHOULDER.toFixed(2)})
      c *= (${(ROOM * ROOM).toFixed(4)} / (1.0 - min(shown, 0.97)) - ${(ROOM - SHOULDER).toFixed(2)}) / shown;
  #endif
    return c;
  }`;

/** Light from here up blooms, easing in over the knee either side. */
const BLOOM_THRESHOLD = 0.92;
const BLOOM_KNEE = 0.3;
/** The share of all light a lens scatters, whatever its brightness. */
const BLOOM_VEIL = 0.045;

/**
 * The scene down to a quarter of its size, keeping what blooms: the light
 * past the threshold, and a small share of the rest (a lens's own veil). Four
 * bilinear taps cover all sixteen pixels, so a hairline never slips between
 * them; each weighs less the brighter it is (Karis), so one hot pixel cannot
 * flicker into a disc.
 */
export const BRIGHT_FRAGMENT = /* glsl */ `
  uniform sampler2D uMap;
  uniform vec2 uTexel;
  varying vec2 vUv;
  ${SANE}
  ${UNPACK}
  vec4 tap(vec2 o) {
    vec3 c = unpack(min(sane(texture2D(uMap, vUv + o * uTexel).rgb), 3.0));
    float peak = max(c.r, max(c.g, c.b));
    float over = clamp(peak - ${(BLOOM_THRESHOLD - BLOOM_KNEE).toFixed(3)}, 0.0, ${(2 * BLOOM_KNEE).toFixed(3)});
    over = max(over * over / ${(4 * BLOOM_KNEE).toFixed(3)}, peak - ${BLOOM_THRESHOLD.toFixed(3)});
    c *= ${BLOOM_VEIL.toFixed(3)} + max(over, 0.0) / max(peak, 1e-4);
    float w = 1.0 / (1.0 + peak);
    return vec4(c * w, w);
  }
  void main() {
    vec4 s = tap(vec2(-1.0, -1.0)) + tap(vec2(1.0, -1.0)) + tap(vec2(-1.0, 1.0)) + tap(vec2(1.0, 1.0));
    gl_FragColor = vec4(s.rgb / s.a, 1.0);
  }`;

/** Half the size again (the dual filter's way down: five taps). */
export const DOWN_FRAGMENT = /* glsl */ `
  uniform sampler2D uMap;
  uniform vec2 uTexel;
  varying vec2 vUv;
  void main() {
    vec3 c = texture2D(uMap, vUv).rgb * 4.0;
    c += texture2D(uMap, vUv + vec2(-1.0, -1.0) * uTexel).rgb;
    c += texture2D(uMap, vUv + vec2(1.0, -1.0) * uTexel).rgb;
    c += texture2D(uMap, vUv + vec2(-1.0, 1.0) * uTexel).rgb;
    c += texture2D(uMap, vUv + vec2(1.0, 1.0) * uTexel).rgb;
    gl_FragColor = vec4(c / 8.0, 1.0);
  }`;

/** Twice the size (a tent of four taps of `uMap`), over the same size's own light (`uOver`). */
export const UP_FRAGMENT = /* glsl */ `
  uniform sampler2D uMap;
  uniform sampler2D uOver;
  uniform vec2 uTexel;
  uniform float uGain;
  varying vec2 vUv;
  void main() {
    vec2 o = uTexel * ${TAPS.up.toFixed(3)};
    vec3 c = texture2D(uMap, vUv - o).rgb;
    c += texture2D(uMap, vUv + vec2(o.x, -o.y)).rgb;
    c += texture2D(uMap, vUv + vec2(-o.x, o.y)).rgb;
    c += texture2D(uMap, vUv + o).rgb;
    gl_FragColor = vec4(texelFetch(uOver, ivec2(gl_FragCoord.xy), 0).rgb + c * (0.25 * uGain), 1.0);
  }`;

/**
 * The picture for the display: the scene and its bloom, the lens's vignette,
 * the tone curve, the grade (a gentle contrast curve, its shadows cool and
 * its highlights a breath warm), and a dither of half a step of the display's
 * 8 bits, so the night's long gradients show no bands.
 *
 * The tone curve is a film's shoulder alone: light under SHOULDER keeps the
 * colour it was painted (the night, the glass, the marks), and over it the
 * brightest channel rolls off toward white with the others keeping their
 * share of it, so a level's edge stays its own hue however hot it burns,
 * paling only a little.
 *
 * The dither is the same for a pixel in every frame: the picture at rest is
 * still, and a frame drawn in part comes out as the whole one does.
 *
 * It is opaque: what alpha the scene leaves in its target is the scene's own
 * business (its layers may blend by it), and never the page's behind.
 */
export const FINISH_FRAGMENT = /* glsl */ `
  uniform sampler2D uMap;
  uniform sampler2D uBloomMap;
  uniform float uBloom;
  uniform float uVignette;
  // The lens over the canvas's pixels: a scale and an offset, 1 from its middle to a corner
  uniform vec4 uLens;
  varying vec2 vUv;
  ${SANE}
  ${UNPACK}
  void main() {
    vec3 c = unpack(sane(texelFetch(uMap, ivec2(gl_FragCoord.xy), 0).rgb)) + texture2D(uBloomMap, vUv).rgb * uBloom;
    vec2 q = gl_FragCoord.xy * uLens.xy + uLens.zw;
    float away = dot(q, q);
    c *= 1.0 - uVignette * away * away * (1.6 - 0.6 * away);
    // The shoulder, and what it takes off the brightest channel
    float peak = max(c.r, max(c.g, c.b));
    float over = max(peak - ${SHOULDER.toFixed(2)}, 0.0);
    float off = over * over / (over + ${ROOM.toFixed(2)});
    c = mix(c * (1.0 - off / max(peak, 1e-5)), vec3(peak - off), 1.0 - 1.0 / (0.16 * off + 1.0));
    vec3 d = sqrt(c);
    // The grade, on what the eye sees
    float light = dot(d, vec3(0.2126, 0.7152, 0.0722));
    d += d * (1.0 - d) * (d - 0.42) * 0.22;
    d += mix(vec3(-0.004, 0.0, 0.007), vec3(0.008, 0.002, -0.008), clamp(light * 1.25 - 0.06, 0.0, 1.0))
      * clamp(light * 12.0, 0.0, 1.0);
    // Interleaved gradient noise (Jimenez): even at any scale, 0 to 1
    float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    gl_FragColor = vec4(d + (noise - 0.5) / 255.0, 1.0);
  }`;

/** A share of a picture, laid over the average of those before it (refine.ts). */
export const BLEND_FRAGMENT = /* glsl */ `
  uniform sampler2D uMap;
  uniform vec2 uTexel;
  uniform float uShare;
  ${SANE}
  void main() {
    vec3 c = sane(texelFetch(uMap, ivec2(gl_FragCoord.xy), 0).rgb);
    c *= c;
    float peak = max(c.r, max(c.g, c.b));
    if (peak > ${SHOULDER.toFixed(2)})
      c *= (1.0 - ${(ROOM * ROOM).toFixed(4)} / (peak + ${(ROOM - SHOULDER).toFixed(2)})) / peak;
    gl_FragColor = vec4(sqrt(c), uShare);
  }`;
