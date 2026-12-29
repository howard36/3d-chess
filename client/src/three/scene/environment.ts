import {
  ClampToEdgeWrapping,
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  RGBFormat,
  UnsignedInt5999Type,
} from 'three';
import { fromStoredText } from '../pieces/bytes';
import { STUDIO_IRRADIANCE, STUDIO_MAP } from './environment.studio';
import { shared } from './dispose';

// The light the armies stand in: a small HDR environment, a photographer's
// studio at night (environmentBake.ts says what hangs where), worked out
// offline as image-based lighting wants it. What a matt surface gathers from
// all of it is nine colours (spherical harmonics, `studioIrradiance`); what a
// glossy one gives back is one read of an octahedral map (`studioLight`)
// whose levels hold the studio as ever rougher mirrors see it (the first
// half of the split sum; the second is the shader's own fit).

/** The map's side, and how many levels it holds (environmentBake.ts's; the test compares). */
const SIZE = 32;
const LEVELS = 4;

/** The map's levels, decoded from their text. */
export const decodeStudio = (text: string = STUDIO_MAP) => {
  const texels = new Uint32Array(fromStoredText(text).buffer);
  let at = 0;
  return Array.from({ length: LEVELS }, (_, level) => {
    const size = SIZE >> level;
    const data = texels.subarray(at, (at += size * size));
    return { data, width: size, height: size };
  });
};

let map: DataTexture | null = null;
/** The studio's map, made once and shared by every piece (never disposed). */
export const studioMap = (): DataTexture => {
  if (map) return map;
  const levels = decodeStudio();
  map = shared(new DataTexture(levels[0].data, SIZE, SIZE, RGBFormat, UnsignedInt5999Type));
  map.mipmaps = levels as unknown as DataTexture['mipmaps'];
  map.generateMipmaps = false;
  map.minFilter = LinearMipmapLinearFilter;
  map.magFilter = LinearFilter;
  map.wrapS = map.wrapT = ClampToEdgeWrapping;
  map.needsUpdate = true;
  return map;
};

const rgb = (k: number) => `vec3(${STUDIO_IRRADIANCE[k].map((v) => v.toFixed(4)).join(', ')})`;

/**
 * GLSL (directions in view space: the studio rides with the camera):
 * `vec3 studioIrradiance(vec3 n)`, the light a matt surface facing n gathers
 * (over pi: times its albedo, what it shows); `vec3 studioLight(vec3 r,
 * float roughness)`, what a surface of that perceptual roughness (from a
 * quarter up: the map holds none smoother) gives back from the direction r. Needs the uniform uStudio (studioMap()).
 */
export const STUDIO_GLSL = /* glsl */ `
  uniform highp sampler2D uStudio;
  vec3 studioIrradiance(vec3 n) {
    return max(
      ${rgb(0)} + ${rgb(1)} * n.y + ${rgb(2)} * n.z + ${rgb(3)} * n.x
        + ${rgb(4)} * (n.x * n.y) + ${rgb(5)} * (n.y * n.z)
        + ${rgb(6)} * (3.0 * n.z * n.z - 1.0)
        + ${rgb(7)} * (n.x * n.z) + ${rgb(8)} * (n.x * n.x - n.y * n.y),
      vec3(0.0));
  }
  vec3 studioLight(vec3 r, float roughness) {
    vec2 p = r.xz / (abs(r.x) + abs(r.y) + abs(r.z));
    if (r.y < 0.0) p = (1.0 - abs(p.yx)) * vec2(p.x < 0.0 ? -1.0 : 1.0, p.y < 0.0 ? -1.0 : 1.0);
    return textureLod(uStudio, p * 0.5 + 0.5, roughness * ${LEVELS.toFixed(1)} - 1.0).rgb;
  }`;
