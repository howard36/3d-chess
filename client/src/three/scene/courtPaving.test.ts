import { describe, expect, it } from 'vitest';
import { PAVING_MEAN, pavingTexels, SLABS_ACROSS } from './courtPaving';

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

  it('lies level on average, so far off it is plain still stone, as under the tower', () => {
    const sum = [0, 0, 0, 0];
    for (let k = 0; k < data.length; k++) sum[k % 4] += data[k];
    const mean = sum.map((s) => s / (data.length / 4));
    expect(Math.abs(mean[0] - 128)).toBeLessThan(2);
    expect(Math.abs(mean[1] - 128)).toBeLessThan(2);
    // What the shader puts in its place in the tower's shade
    expect(mean[2] / 255).toBeCloseTo(PAVING_MEAN.tone, 1);
    expect(mean[3] / 255).toBeCloseTo(PAVING_MEAN.gloss, 1);
  });
});
