import { describe, expect, it } from 'vitest';
import { grainMap, grainTexels } from './glazeDetail';

describe('the stone the armies are cut from', () => {
  const texels = grainTexels();
  const size = Math.sqrt(texels.length / 4);
  const channel = (k: number) => Array.from({ length: size * size }, (_, i) => texels[i * 4 + k]);
  const mean = (v: number[]) => v.reduce((s, x) => s + x, 0) / v.length;

  it('is the same every time, and shared by every piece', () => {
    expect(grainTexels()).toEqual(texels);
    expect(grainMap()).toBe(grainMap());
  });

  it('is level on the whole, and mostly plain stone between its veins', () => {
    expect(mean(channel(0))).toBeCloseTo(127.5, -1);
    expect(mean(channel(1))).toBeCloseTo(127.5, -1);
    const veins = channel(3);
    expect(Math.max(...veins)).toBeGreaterThan(200);
    expect(mean(veins)).toBeLessThan(80);
  });

  it('repeats with no seam', () => {
    // Across the tile's edge a texel differs from its neighbour no more than
    // any two neighbours inside it do
    const step = (a: number, b: number) => Math.abs(texels[a * 4 + 2] - texels[b * 4 + 2]);
    let inside = 0;
    let across = 0;
    for (let j = 0; j < size; j++) {
      for (let i = 1; i < size; i++)
        inside = Math.max(inside, step(j * size + i, j * size + i - 1));
      across = Math.max(across, step(j * size, j * size + size - 1));
    }
    expect(across).toBeLessThanOrEqual(inside);
  });
});
