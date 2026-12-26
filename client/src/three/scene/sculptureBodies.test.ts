import { describe, expect, it } from 'vitest';
import { PieceType } from '../../engine/pieces';
import { BACKDROP_END } from './backdropCache';
import { BODY_ORDER, bodyGeometry, bodyMaterial, bodyRows } from './sculptureBodies';
import { outlineWidthAt, silhouetteOf } from './sculptures';
import { GARDEN } from './stage';

// The giants' bodies: solids of black glass just inside the outlines their
// tubes follow, facing out all round, drawn as the garden must be.

const TURNED = [
  PieceType.King,
  PieceType.Queen,
  PieceType.Rook,
  PieceType.Bishop,
  PieceType.Unicorn,
];

describe("the giants' bodies", () => {
  it('stand just inside the outline their tube follows, from the foot up', () => {
    for (const type of TURNED) {
      const outline = silhouetteOf(type);
      const rows = bodyRows(type);
      expect(rows.length, type).toBeGreaterThan(8);
      rows.forEach(({ y, ring }, j) => {
        if (j) expect(y).toBeGreaterThanOrEqual(rows[j - 1].y);
        const r = Math.max(...ring.map(([x, z]) => Math.hypot(x, z)));
        expect(r, `${type} at ${y}`).toBeLessThanOrEqual(outlineWidthAt(outline, y) + 1e-9);
      });
    }
  });

  it('face outward, with a sound normal at every point', () => {
    const g = bodyGeometry();
    const p = g.getAttribute('position');
    const n = g.getAttribute('normal');
    const slot = g.getAttribute('aSculpt');
    const outward = new Map<number, number>();
    for (let k = 0; k < p.count; k++) {
      const [x, z, nx, nz] = [p.getX(k), p.getZ(k), n.getX(k), n.getZ(k)];
      expect(Math.hypot(nx, n.getY(k), nz)).toBeCloseTo(1, 4);
      outward.set(slot.getX(k), (outward.get(slot.getX(k)) ?? 0) + x * nx + z * nz);
    }
    expect(outward.size).toBe(GARDEN.length);
    for (const [i, sum] of outward) expect(sum, GARDEN[i].square).toBeGreaterThan(0);
  });

  it('are drawn with the garden: in the opaque list, no depth, before the tubes', () => {
    const m = bodyMaterial();
    expect(m.transparent).toBe(false);
    expect(m.depthWrite).toBe(false);
    expect(BODY_ORDER).toBeLessThan(-870);
    expect(BODY_ORDER).toBeLessThan(BACKDROP_END);
    // Coarse: only the light on them is seen
    expect(bodyGeometry().index!.count / 3).toBeLessThan(20000);
  });
});
