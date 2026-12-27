import { describe, expect, it } from 'vitest';
import { PieceType } from '../../engine/pieces';
import { wholePiece } from '../scene/occlusion';
import { roundTurned } from './round';

describe('a piece with more sides (the lobby’s kings)', () => {
  const king = wholePiece(PieceType.King);
  const before = Array.from(king.getAttribute('position').array);
  const round = roundTurned(king, 3, 48);
  const at = (g: typeof king, name: string) => g.getAttribute(name);

  it('is as large, and leaves the set alone', () => {
    expect(Array.from(king.getAttribute('position').array)).toEqual(before);
    for (const side of ['min', 'max'] as const)
      expect(round.boundingBox![side].distanceTo(king.boundingBox![side])).toBeLessThan(0.002);
    expect(round.index!.count).toBeGreaterThan(king.index!.count * 1.8);
    expect(Math.max(...round.index!.array)).toBe(at(round, 'position').count - 1);
    expect(at(round, 'position').count).toBeLessThan(65536);
  });

  it('has a foot with no corners: every vertex of its rim on one circle, 5 degrees apart', () => {
    const p = at(round, 'position');
    const part = at(round, 'uv');
    const angles = new Set<number>();
    const radius = king.boundingBox!.max.x;
    for (let v = 0; v < p.count; v++) {
      if (part.getY(v) < 3.5) continue;
      const r = Math.hypot(p.getX(v), p.getZ(v));
      if (r < radius - 1e-4) continue;
      expect(r).toBeCloseTo(radius, 5);
      angles.add(Math.round((Math.atan2(p.getZ(v), p.getX(v)) * 180) / Math.PI + 360) % 360);
    }
    expect(angles.size).toBe(72);
  });

  it('keeps every normal whole, and every part and its occlusion within the piece’s own', () => {
    const n = at(round, 'normal');
    const uv = at(round, 'uv');
    const parts = new Set<number>();
    for (let v = 0; v < n.count; v++) {
      expect(Math.abs(Math.hypot(n.getX(v), n.getY(v), n.getZ(v)) - 1)).toBeLessThan(0.02);
      expect(uv.getX(v)).toBeGreaterThanOrEqual(0);
      expect(uv.getX(v)).toBeLessThanOrEqual(1);
      parts.add(uv.getY(v));
    }
    expect([...parts].sort()).toEqual([0, 1, 2, 4]);
  });
});
