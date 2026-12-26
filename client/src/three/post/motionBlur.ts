import { Matrix4, NoBlending, ShaderMaterial, Vector2 } from 'three';
import type { Camera, Texture } from 'three';
import { GROUND_Y } from '../scene/palette';
import { SCREEN_VERTEX } from './shaders';

// Motion blur, of the world and never of the board: while the view turns, the
// garden is smeared along the way each of its pixels has moved since the last
// frame, over half the frame (a film camera's shutter), before the tower is
// drawn over it (backdropCache.tsx). The tower stays as sharp as at rest, so
// a player can read it while turning it, and the world sweeping by behind no
// longer strobes.
//
// A pixel's velocity comes from the camera's last two poses and where the
// garden is there: on the plain, where the eye's ray meets it, or, over the
// horizon, as far off as the sculptures. (The garden writes no depth.)

/** How long the shutter is open, as a share of the time between two frames. */
const SHUTTER = 0.5;
/** The longest smear, as a share of the picture's height: a flick of the view stays readable. */
const LONGEST = 0.035;
/** How far off the garden over the horizon is taken to be (world units). */
const FAR = 60;
/** The shortest smear worth drawing (px, at the picture's corners). */
const SHORTEST = 1;
const TAPS = 9;

const fragment = /* glsl */ `
  uniform sampler2D uMap;
  uniform mat4 uToWorld;
  uniform mat4 uLast;
  uniform vec3 uEye;
  uniform vec2 uSize;
  varying vec2 vUv;
  void main() {
    vec4 far = uToWorld * vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
    vec3 ray = normalize(far.xyz / far.w - uEye);
    float down = (${GROUND_Y.toFixed(4)} - uEye.y) / min(ray.y, -1e-4);
    vec4 was = uLast * vec4(uEye + ray * min(down, ${FAR.toFixed(1)}), 1.0);
    vec2 way = (vUv - (was.xy / max(was.w, 1e-4) * 0.5 + 0.5)) * uSize * ${SHUTTER.toFixed(2)};
    float most = uSize.y * ${LONGEST.toFixed(3)};
    way *= min(1.0, most / max(length(way), 1e-3)) / uSize;
    // Each pixel's taps start off a little apart, so a long smear shows no steps
    float start = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;
    vec4 sum = vec4(0.0);
    for (int i = 0; i < ${TAPS}; i++) {
      float t = (float(i) + start) / ${(TAPS - 1).toFixed(1)} - 0.5;
      sum += texture2D(uMap, vUv + way * t);
    }
    gl_FragColor = sum / ${TAPS.toFixed(1)};
  }`;

export const motionBlurMaterial = () =>
  new ShaderMaterial({
    uniforms: {
      uMap: { value: null as Texture | null },
      uToWorld: { value: new Matrix4() },
      uLast: { value: new Matrix4() },
      uEye: { value: null },
      uSize: { value: new Vector2(1, 1) },
    },
    vertexShader: SCREEN_VERTEX,
    fragmentShader: fragment,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    blending: NoBlending,
  });

/** The camera's world-to-clip matrix. */
export const worldToClip = (camera: Camera, out: Matrix4) =>
  out.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);

const toWorld = new Matrix4();
const moved = new Matrix4();

/**
 * How far, at most, the garden at the picture's corners has moved since the
 * view was `last` (px, a picture `height` tall and `aspect` times as wide).
 */
export const cornerTravel = (camera: Camera, last: Matrix4, height: number, aspect: number) => {
  toWorld.copy(camera.matrixWorld).multiply(camera.projectionMatrixInverse);
  const e = moved.multiplyMatrices(last, toWorld).elements;
  let most = 0;
  for (const [x, y] of [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ]) {
    // (at the far plane: the turn alone, near enough all of the garden's motion)
    const w = e[3] * x + e[7] * y + e[11] + e[15];
    const px = (e[0] * x + e[4] * y + e[8] + e[12]) / w;
    const py = (e[1] * x + e[5] * y + e[9] + e[13]) / w;
    most = Math.max(most, Math.hypot((px - x) * aspect, py - y) * 0.5 * height);
  }
  return most;
};

/** Sets the blur up for a view that was `last` a frame ago; whether there is any to see. */
export const aimMotionBlur = (
  material: ShaderMaterial,
  camera: Camera,
  last: Matrix4,
  size: { width: number; height: number },
) => {
  const travel = cornerTravel(camera, last, size.height, size.width / Math.max(size.height, 1));
  // (a view that jumped, a frame of the last one long gone, is a cut, not a motion)
  if (travel * SHUTTER < SHORTEST || travel > size.height * 0.5) return false;
  const u = material.uniforms;
  (u.uToWorld.value as Matrix4).copy(toWorld);
  (u.uLast.value as Matrix4).copy(last);
  u.uEye.value = camera.position;
  (u.uSize.value as Vector2).set(size.width, size.height);
  return true;
};
