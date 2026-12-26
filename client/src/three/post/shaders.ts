// The post pipeline's shaders (pipeline.ts): full-screen passes over the
// scene's HDR picture. The scene is drawn as the display would show it
// (sRGB-encoded, so its see-through layers blend as they were painted to),
// in half floats, so light can go past the display's white: `toLinear` gives
// back the light itself, which is what bloom and tone mapping work on.

/** A full-screen triangle's vertex shader; `vUv` runs 0 to 1 over the view. */
export const SCREEN_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = position.xy * 0.5 + 0.5;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }`;

const TRANSFER = /* glsl */ `
  // sRGB's transfer both ways, carried on past white
  vec3 toLinear(vec3 c) {
    return mix(pow((c + 0.055) / 1.055, vec3(2.4)), c / 12.92, vec3(lessThanEqual(c, vec3(0.04045))));
  }
  vec3 toDisplay(vec3 c) {
    return mix(1.055 * pow(c, vec3(0.41666)) - 0.055, c * 12.92, vec3(lessThanEqual(c, vec3(0.0031308))));
  }`;

/** Light from here up blooms, easing in over the knee either side (linear light). */
export const BLOOM_THRESHOLD = 0.92;
export const BLOOM_KNEE = 0.3;
/** The share of all light a lens scatters, whatever its brightness. */
export const BLOOM_VEIL = 0.045;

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
  ${TRANSFER}
  vec4 tap(vec2 o) {
    vec3 c = toLinear(clamp(texture2D(uMap, vUv + o * uTexel).rgb, 0.0, 8.0));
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

/** Twice the size (the dual filter's way up: eight taps), added over the level it lands on. */
export const UP_FRAGMENT = /* glsl */ `
  uniform sampler2D uMap;
  uniform vec2 uTexel;
  uniform float uGain;
  varying vec2 vUv;
  void main() {
    vec2 h = uTexel * 0.5;
    vec3 c = texture2D(uMap, vUv + vec2(-2.0 * h.x, 0.0)).rgb;
    c += texture2D(uMap, vUv + vec2(2.0 * h.x, 0.0)).rgb;
    c += texture2D(uMap, vUv + vec2(0.0, -2.0 * h.y)).rgb;
    c += texture2D(uMap, vUv + vec2(0.0, 2.0 * h.y)).rgb;
    c += texture2D(uMap, vUv + vec2(-h.x, h.y)).rgb * 2.0;
    c += texture2D(uMap, vUv + vec2(h.x, h.y)).rgb * 2.0;
    c += texture2D(uMap, vUv + vec2(-h.x, -h.y)).rgb * 2.0;
    c += texture2D(uMap, vUv + vec2(h.x, -h.y)).rgb * 2.0;
    gl_FragColor = vec4(c / 12.0 * uGain, 1.0);
  }`;

/**
 * GLSL: `vec3 filmic(vec3 c)`, the tone curve (linear light in, linear
 * display light out): light under `SHOULDER` as it is, so the night, the
 * glass and the marks keep the colours they were painted, and everything over
 * it rolled off toward white along a film's shoulder. The brightest channel
 * takes the curve and the others keep their share of it, so a level's edge
 * stays its own hue however hot it burns, paling only a little.
 */
export const SHOULDER = 0.68;
const FILMIC = /* glsl */ `
  vec3 filmic(vec3 c) {
    float peak = max(c.r, max(c.g, c.b));
    if (peak < ${SHOULDER.toFixed(2)}) return c;
    float room = ${(1 - SHOULDER).toFixed(2)};
    float to = 1.0 - room * room / (peak + room - ${SHOULDER.toFixed(2)});
    c *= to / peak;
    float pale = 1.0 - 1.0 / (0.16 * (peak - to) + 1.0);
    return mix(c, vec3(to), pale);
  }`;

/**
 * The picture for the display: the scene and its bloom, the lens's vignette,
 * the tone curve, the grade (a gentle contrast curve, its shadows cool and
 * its highlights a breath warm), and a dither of half a step of the display's
 * 8 bits, so the night's long gradients show no bands. The dither is the same
 * for a pixel in every frame: the picture at rest is still, and a frame drawn
 * in part comes out as the whole one does.
 */
export const FINISH_FRAGMENT = /* glsl */ `
  uniform sampler2D uMap;
  uniform sampler2D uBloomMap;
  uniform float uBloom;
  uniform float uVignette;
  uniform float uAspect;
  varying vec2 vUv;
  ${TRANSFER}
  ${FILMIC}
  // Interleaved gradient noise (Jimenez): even at any scale, 0 to 1
  float noise(vec2 p) {
    return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
  }
  void main() {
    vec4 seen = texelFetch(uMap, ivec2(gl_FragCoord.xy), 0);
    vec3 c = toLinear(max(seen.rgb, 0.0));
    c += texture2D(uBloomMap, vUv).rgb * uBloom;
    vec2 q = (vUv - 0.5) * vec2(uAspect, 1.0) / length(vec2(uAspect, 1.0)) * 2.0;
    float away = dot(q, q);
    c *= 1.0 - uVignette * away * away * (1.6 - 0.6 * away);
    c = filmic(c);
    vec3 d = toDisplay(c);
    // The grade, on what the eye sees
    float light = dot(d, vec3(0.2126, 0.7152, 0.0722));
    d += d * (1.0 - d) * (d - 0.42) * 0.22;
    d += mix(vec3(-0.004, 0.0, 0.007), vec3(0.008, 0.002, -0.008), smoothstep(0.05, 0.85, light))
      * smoothstep(0.0, 0.08, light);
    d += (noise(gl_FragCoord.xy) - 0.5) / 255.0;
    gl_FragColor = vec4(clamp(d, 0.0, 1.0), seen.a);
  }`;
