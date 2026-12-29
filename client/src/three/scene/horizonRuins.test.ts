import { describe, expect, it } from 'vitest';
import { ruinsGeometry } from './horizonRuins';
import { BLACK_LOOK, WHITE_LOOK } from './horizonSkyline';
import { MOON } from './skyColor';

// The ruined arcade (horizonRuins.ts): broken off short behind the tower from
// either seat, whole arches on the moon's side of it, in a phone's view too.

/** How far left of a seat's opening look each of the arcade's corners stands (degrees). */
const leftOf = (look: number) => {
  const at = ruinsGeometry().getAttribute('position');
  return Array.from({ length: at.count }, (_, i) => {
    const az = (Math.atan2(at.getX(i), at.getZ(i)) * 180) / Math.PI;
    return ((((az - look) % 360) + 540) % 360) - 180;
  });
};

describe('the ruined arcade', () => {
  it('is finite, and stands on the plain', () => {
    const at = ruinsGeometry().getAttribute('position');
    let low = Infinity;
    for (let i = 0; i < at.count; i++) {
      expect(Number.isFinite(at.getX(i) + at.getY(i) + at.getZ(i))).toBe(true);
      low = Math.min(low, at.getY(i));
    }
    expect(low).toBeCloseTo(0, 5);
  });

  it('leaves a gap behind the tower, and stands under the moon, from either seat', () => {
    for (const look of [WHITE_LOOK, BLACK_LOOK]) {
      const degrees = leftOf(look);
      expect(degrees.filter((d) => d > -4 && d < 0.5)).toHaveLength(0);
      const moon = MOON.azimuth - WHITE_LOOK;
      expect(degrees.some((d) => d > 1 && d < moon)).toBe(true);
      expect(degrees.some((d) => d > moon && d < moon + 5)).toBe(true);
    }
  });
});
