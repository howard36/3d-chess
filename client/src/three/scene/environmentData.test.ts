import { RGBFormat, UnsignedInt5999Type } from 'three';
import { describe, expect, it } from 'vitest';
import { fromStoredText } from '../pieces/bytes';
import { decodeStudio, studioMap } from './environment';
import { STUDIO_IRRADIANCE, STUDIO_MAP } from './environment.studio';
import {
  bakeStudio,
  octaDirection,
  rgb9e5,
  STUDIO_LEVELS,
  STUDIO_SIZE,
  studioLight,
} from './environmentBake';

/** A texel's colour (RGB9E5), as the GPU reads it. */
const decode = (texel: number) => {
  const scale = 2 ** ((texel >>> 27) - 15 - 9);
  return [texel & 511, (texel >>> 9) & 511, (texel >>> 18) & 511].map((m) => m * scale);
};

describe('the studio the armies are lit by', () => {
  it('is what the bake works out now (else run `npm run bake:environment`)', () => {
    const fresh = bakeStudio();
    // Compared as light, a step of the encoding either way: the last bit of
    // a sine may differ between machines
    const stored = new Uint32Array(fromStoredText(STUDIO_MAP).buffer);
    const baked = new Uint32Array(fromStoredText(fresh.base64).buffer);
    expect(stored.length).toBe(baked.length);
    let worst = 0;
    stored.forEach((texel, i) => {
      const a = decode(texel);
      const b = decode(baked[i]);
      a.forEach((c, k) => (worst = Math.max(worst, Math.abs(c - b[k]) / Math.max(...b, 0.01))));
    });
    expect(worst).toBeLessThan(0.005);
    STUDIO_IRRADIANCE.forEach((c, k) =>
      c.forEach((v, i) => expect(v).toBeCloseTo(fresh.irradiance[k][i], 3)),
    );
  });

  it('is handed to the GPU as every level of an HDR map', () => {
    const levels = decodeStudio();
    expect(levels.map((l) => l.width)).toEqual(
      Array.from({ length: STUDIO_LEVELS }, (_, i) => STUDIO_SIZE >> i),
    );
    for (const l of levels) expect(l.data.length).toBe(l.width * l.height);
    const map = studioMap();
    expect(map.format).toBe(RGBFormat);
    expect(map.type).toBe(UnsignedInt5999Type);
    expect(map.mipmaps).toHaveLength(STUDIO_LEVELS);
    expect(map.generateMipmaps).toBe(false);
    // One for every piece
    expect(studioMap()).toBe(map);
  });

  it('has a key brighter than white, and nothing where the map folds', () => {
    const key = studioLight([-0.632, 0.594, 0.498]);
    expect(Math.min(...key)).toBeGreaterThan(5);
    expect(studioLight([0, -1, 0])).toEqual([0, 0, 0]);
    expect(octaDirection(0.5, 0.5)).toEqual([0, 1, 0]);
    const [r, g, b] = decode(rgb9e5([11, 0.5, 0.01]));
    expect(r).toBeCloseTo(11, 1);
    expect(g).toBeCloseTo(0.5, 1);
    expect(b).toBeCloseTo(0.01, 1);
  });
});
