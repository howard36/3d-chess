// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BufferGeometry } from 'three';
import { PieceType } from '../../engine/pieces';
import { pieceSet } from '../pieces';
import { PART_ID, WELL_ID, wholePiece, bakedSet, preloadBakedSet } from './occlusion';

// The baked occlusion must shade crevices, not open surfaces: the rook's
// hollow is shut in, the outside of its tower open, and every value is a
// share between 0 and 1.

const samples = (type: PieceType) => {
  const g = wholePiece(type);
  const p = g.getAttribute('position');
  const n = g.getAttribute('normal');
  const uv = g.getAttribute('uv');
  return Array.from({ length: p.count }, (_, i) => ({
    x: p.getX(i),
    y: p.getY(i),
    z: p.getZ(i),
    // The normal's share pointing out from the axis (negative: facing in)
    out: (n.getX(i) * p.getX(i) + n.getZ(i) * p.getZ(i)) / (Math.hypot(p.getX(i), p.getZ(i)) || 1),
    ao: uv.getX(i),
    part: uv.getY(i),
  }));
};

describe('baked occlusion', () => {
  // Builds and bakes every piece (the sculpted knight takes a while)
  it(
    'bakes a share in 0..1 and a part id into every vertex of every piece',
    { timeout: 30000 },
    () => {
      const parts = new Set([...Object.values(PART_ID), WELL_ID]);
      for (const type of Object.values(PieceType)) {
        const s = samples(type);
        expect(s.length).toBeGreaterThan(100);
        expect(Math.min(...s.map((v) => v.ao))).toBeGreaterThanOrEqual(0);
        expect(Math.max(...s.map((v) => v.ao))).toBeLessThanOrEqual(1);
        expect(s.every((v) => parts.has(v.part))).toBe(true);
        const mean = s.reduce((a, v) => a + v.ao, 0) / s.length;
        // Mostly open: a piece is not shaded all over
        expect(mean).toBeGreaterThan(0.6);
      }
    },
  );

  it("darkens the inside of the rook's well and keeps its tower's outside open", () => {
    const s = samples(PieceType.Rook);
    const top = Math.max(...s.map((v) => v.y));
    const r = (v: { x: number; z: number }) => Math.hypot(v.x, v.z);
    // The inside of its well, below the battlements
    const hollow = s.filter(
      (v) => v.y > top - 0.1 && v.y < top - 0.07 && r(v) > 0.05 && v.out < -0.6,
    );
    const wall = s.filter((v) => v.y > 0.25 && v.y < 0.3 && r(v) > 0.1);
    const mean = (xs: typeof s) => xs.reduce((a, v) => a + v.ao, 0) / xs.length;
    expect(hollow.length).toBeGreaterThan(0);
    expect(wall.length).toBeGreaterThan(0);
    expect(mean(hollow)).toBeLessThan(mean(wall) - 0.25);
    expect(mean(wall)).toBeGreaterThan(0.85);
  });

  it('draws every piece with its precomputed occlusion, none worked out in the browser', async () => {
    // A piece that leaves its stored occlusion unused bakes its own, the same
    // bytes, only slower: store a value no bake gives, and look for it
    const STORED = 2;
    vi.resetModules();
    vi.doMock('./occlusionData', async (importOriginal) => {
      const original = await importOriginal<typeof import('./occlusionData')>();
      const decodeOcclusion: typeof original.decodeOcclusion = (data) => {
        const decoded = original.decodeOcclusion(data);
        for (const type of Object.values(PieceType))
          decoded[type]?.forEach((ao) => ao.fill(STORED));
        return decoded;
      };
      return { ...original, decodeOcclusion };
    });
    try {
      const { loadPieceData } = await import('../pieces/pieceData');
      await loadPieceData();
      const fresh = await import('./occlusion');
      const workedOut = Object.values(PieceType).filter((type) => {
        const uv = fresh.wholePiece(type).getAttribute('uv');
        return Array.from({ length: uv.count }, (_, i) => uv.getX(i)).some((ao) => ao !== STORED);
      });
      expect(workedOut).toEqual([]);
    } finally {
      vi.doUnmock('./occlusionData');
    }
  });

  it('bakes into copies, never the shared set', () => {
    expect(bakedSet()[PieceType.Pawn].body).not.toBe(pieceSet()[PieceType.Pawn].body);
    expect(pieceSet()[PieceType.Pawn].body.getAttribute('uv')).not.toBe(
      bakedSet()[PieceType.Pawn].body.getAttribute('uv'),
    );
  });
});

describe('before the set’s data has loaded (the lobby)', () => {
  it('builds the king, baked as with the data, and refuses the other pieces', async () => {
    vi.resetModules();
    const fresh = await import('./occlusion');
    const king = fresh.wholePiece(PieceType.King);
    expect(king.getAttribute('uv').array).toEqual(
      wholePiece(PieceType.King).getAttribute('uv').array,
    );
    expect(() => fresh.wholePiece(PieceType.Rook)).toThrow(/loadPieceData/);
  });
});

describe('preloadBakedSet', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('builds the set one piece per task, on timers where there is no idle callback (Safari, iOS)', async () => {
    // A set nothing has drawn from yet: a piece is baked once, then kept
    vi.resetModules();
    const fresh = await import('./occlusion');
    const source = (await import('../pieces')).pieceSet();
    const { loadPieceData } = await import('../pieces/pieceData');
    const tasks: (() => void)[] = [];
    const timer = vi.fn((run: () => void) => tasks.push(run));
    vi.stubGlobal('requestIdleCallback', undefined);
    vi.stubGlobal('setTimeout', timer);
    const clone = vi.spyOn(BufferGeometry.prototype, 'clone');
    fresh.preloadBakedSet();
    await loadPieceData();
    // One task per piece, each asking for the next, and the last finding
    // none: the king's, then the others' once their data is in
    const types = Object.values(PieceType);
    const baked: PieceType[][] = [];
    for (let i = 0; i < 20 && tasks.length > 0; i++) {
      clone.mockClear();
      tasks.shift()!();
      // Baking a piece copies its parts
      const copied = new Set(clone.mock.contexts);
      baked.push(types.filter((type) => copied.has(source[type].body)));
    }
    expect(baked.filter((task) => task.length > 0)).toEqual(types.map((type) => [type]));
    expect(timer).toHaveBeenCalledTimes(types.length + 2);
  });

  it('uses the idle callback where there is one', () => {
    const idle = vi.fn();
    vi.stubGlobal('requestIdleCallback', idle);
    preloadBakedSet();
    expect(idle).toHaveBeenCalledTimes(1);
  });
});
