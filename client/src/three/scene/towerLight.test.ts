import { describe, expect, it } from 'vitest';
import { LEVEL_HEIGHTS, mirrorBlur, mirrorLobe, poolFall } from './towerLight';

// The tower given back by the wet stone: blurrier the further its light
// travels and the more it grazes, never brighter for being blurred, and a
// pool of light that turns from the lowest level's colour to the higher
// levels' going out.

describe("the tower's light on the stone", () => {
  it('hangs every level over the stone, A lowest', () => {
    expect(LEVEL_HEIGHTS).toHaveLength(5);
    expect(LEVEL_HEIGHTS[0]).toBeGreaterThan(1);
    for (let i = 1; i < 5; i++) expect(LEVEL_HEIGHTS[i]).toBeGreaterThan(LEVEL_HEIGHTS[i - 1]);
  });

  it('blurs an edge with distance, roughness and grazing, more along the view than across it', () => {
    const across = mirrorBlur(0.03, 5, 0, 0.3);
    expect(mirrorBlur(0.03, 9, 0, 0.3)).toBeGreaterThan(across);
    expect(mirrorBlur(0.06, 5, 0, 0.3)).toBeGreaterThan(across);
    expect(mirrorBlur(0.03, 5, 0.95, 0.3)).toBeGreaterThan(across * 2);
    // A perfect mirror still has a finite edge
    expect(mirrorBlur(0, 5, 0.95, 0.3)).toBeGreaterThan(0);
  });

  it('returns an edge brightest at its middle, falling steadily to nothing, slower outside its square', () => {
    expect(mirrorLobe(0)).toBeCloseTo(1, 6);
    let last = 1;
    for (let k = 0.1; k < 200; k += 0.1) {
      const v = mirrorLobe(k);
      expect(v).toBeLessThan(last);
      expect(mirrorLobe(-k)).toBeLessThan(v);
      last = v;
    }
    expect(last).toBeLessThan(0.001);
  });

  it('pools rose under the tower and the higher levels further out', () => {
    const share = (level: number, d: number) => {
      const all = LEVEL_HEIGHTS.map((h) => poolFall(h, d));
      return all[level] / all.reduce((a, b) => a + b, 0);
    };
    expect(share(0, 0)).toBeGreaterThan(share(4, 0) * 3);
    expect(share(4, 14)).toBeGreaterThan(share(0, 14));
    expect(poolFall(LEVEL_HEIGHTS[0], 20)).toBeLessThan(poolFall(LEVEL_HEIGHTS[0], 0) / 100);
  });
});
