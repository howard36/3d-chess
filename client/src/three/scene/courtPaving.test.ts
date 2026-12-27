import { describe, expect, it } from 'vitest';
import { pavingTexels, SLABS_ACROSS } from './courtPaving';

// The paving's tile (courtPaving.ts): one square of the colossal board, its
// slabs met by dark joints, closing up where one tile meets the next.

const { data, size } = pavingTexels();
const at = (i: number, j: number) => {
  const wrap = (n: number) => ((n % size) + size) % size;
  return data.subarray((wrap(j) * size + wrap(i)) * 4, (wrap(j) * size + wrap(i)) * 4 + 4);
};
const slab = size / SLABS_ACROSS;

describe('the paving', () => {
  it('has a dark, dry joint between every two slabs, and stone inside each', () => {
    for (let r = 0; r < SLABS_ACROSS; r++)
      for (let c = 0; c < SLABS_ACROSS; c++) {
        const mid = at((c + 0.5) * slab, (r + 0.5) * slab);
        const joint = at(c * slab, (r + 0.5) * slab);
        expect(joint[2]).toBeLessThan(mid[2] * 0.6);
        expect(joint[3]).toBeLessThan(mid[3] * 0.6);
      }
  });

  it('closes up at its sides: no seam where a tile meets the next', () => {
    // A joint lies on the tile's sides: as dark either side of it
    let worst = 0;
    for (let j = 0; j < size; j++) worst = Math.max(worst, Math.abs(at(-1, j)[2] - at(0, j)[2]));
    expect(worst).toBeLessThan(60);
  });

  it('lies level on average, so far off it is plain still stone', () => {
    let x = 0;
    let z = 0;
    for (let k = 0; k < data.length; k += 4) {
      x += data[k];
      z += data[k + 1];
    }
    const n = data.length / 4;
    expect(Math.abs(x / n - 128)).toBeLessThan(2);
    expect(Math.abs(z / n - 128)).toBeLessThan(2);
  });
});
