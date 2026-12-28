import { describe, expect, it } from 'vitest';
import { MathUtils } from 'three';
import { PieceType } from '../../engine/pieces';
import {
  BLACK_LOOK,
  columnTop,
  RANGES,
  silhouetteColumn,
  silhouetteOf,
  skylineOf,
  WHITE_LOOK,
} from './horizonSkyline';
import type { Range, Skyline } from './horizonSkyline';

// The far hills' skylines: closed round the horizon, rock only above the
// ground, and the pieces in them where each seat can find them.

const DEG = Math.PI / 180;
const skylines = RANGES.map((r) => ({ range: r, skyline: skylineOf(r) }));

/** The angle between a column's azimuth (radians) and another (degrees), in radians. */
const apart = (a: number, at: number) =>
  Math.abs(Math.atan2(Math.sin(a - at * DEG), Math.cos(a - at * DEG)));

/** The columns within `half` degrees of an azimuth (degrees). */
const near = ({ azimuth, columns }: Skyline, at: number, half: number) =>
  columns.filter((_, i) => apart(azimuth[i], at) <= half * DEG);

/** The skyline's height at an azimuth (radians), between the columns either side of it. */
const topAt = ({ azimuth, columns }: Skyline, at: number) => {
  const i = Math.max(
    azimuth.findIndex((a) => a >= at),
    1,
  );
  const along = (at - azimuth[i - 1]) / (azimuth[i] - azimuth[i - 1]);
  return MathUtils.lerp(columnTop(columns[i - 1]), columnTop(columns[i]), along);
};

describe('the far hills', () => {
  it('go all the way round and close up behind', () => {
    for (const { skyline } of skylines) {
      const { azimuth, columns } = skyline;
      expect(azimuth[0]).toBe(0);
      expect(azimuth[azimuth.length - 1]).toBeCloseTo(Math.PI * 2);
      for (let i = 1; i < azimuth.length; i++) expect(azimuth[i]).toBeGreaterThan(azimuth[i - 1]);
      expect(columns[columns.length - 1]).toEqual(columns[0]);
    }
  });

  it('are rock from the ground up, in runs that never overlap', () => {
    for (const { skyline } of skylines)
      for (const c of skyline.columns) {
        expect(c.length % 2).toBe(0);
        expect(c[0]).toBe(0);
        for (let i = 1; i < c.length; i++) expect(c[i]).toBeGreaterThan(c[i - 1]);
      }
  });

  it('stay low: a dim band at the top of the frame, never a wall', () => {
    for (const { range, skyline } of skylines) {
      const top = Math.max(...skyline.columns.map(columnTop));
      // Under 5° above the horizon even from the camera's lowest
      expect(Math.atan2(top, range.radius) / DEG).toBeLessThan(5);
    }
  });

  it('raise each piece to its height, and only near its place', () => {
    for (const { range, skyline } of skylines) {
      for (const s of range.summits) {
        const here = Math.max(...near(skyline, s.azimuth, 1.5).map(columnTop));
        expect(Math.abs(here - s.top)).toBeLessThan(0.8);
      }
      // Clear of every piece and the hill it stands on, the range is as it
      // would be with no pieces (whose columns stand at other azimuths)
      const plain = skylineOf({ ...range, summits: [] });
      const clear = skyline.azimuth.flatMap((a, i) =>
        range.summits.every((s) => apart(a, s.azimuth) > 8 * DEG) ? [i] : [],
      );
      expect(clear.length).toBeGreaterThan(skyline.columns.length / 3);
      for (const i of clear) {
        const a = skyline.azimuth[i];
        const raised = columnTop(skyline.columns[i]) - topAt(plain, a);
        expect(Math.abs(raised), `at ${(a / DEG).toFixed(1)}°`).toBeLessThan(0.2);
      }
    }
  });

  it('show sky through a piece where the piece does: the cross, the mitre, the muzzle', () => {
    const [far, nearRange] = skylines;
    const split = (s: Skyline, at: number) => near(s, at, 3).some((c) => c.length > 2);
    const king = far.range.summits.find((s) => s.type === PieceType.King)!;
    const bishop = nearRange.range.summits.find((s) => s.type === PieceType.Bishop)!;
    const knight = nearRange.range.summits.find((s) => s.type === PieceType.Knight)!;
    expect(split(far.skyline, king.azimuth)).toBe(true);
    expect(split(nearRange.skyline, bishop.azimuth)).toBe(true);
    expect(split(nearRange.skyline, knight.azimuth)).toBe(true);
    // A plain range is one run everywhere
    const plain: Range = { ...nearRange.range, summits: [] };
    expect(skylineOf(plain).columns.every((c) => c.length === 2)).toBe(true);
  });

  it('give each seat a piece or two in its opening view, clear of the tower', () => {
    // The desktop frame spans about 27° either side of the line, the tower about 9°
    // (and the sculptures flanking it, horizonPlacement.test.ts, keep them out wide)
    for (const look of [WHITE_LOOK, BLACK_LOOK]) {
      const beside = RANGES.flatMap((r) => r.summits).filter((s) => {
        const d = Math.abs(((s.azimuth - look + 540) % 360) - 180);
        return d > 12 && d < 30;
      });
      expect(beside.length, `look ${look}`).toBeGreaterThanOrEqual(2);
    }
  });
});

describe('a piece silhouette', () => {
  it('is solid through its body and clear beside it', () => {
    for (const type of Object.values(PieceType)) {
      const s = silhouetteOf(type);
      const mid = silhouetteColumn(s, 0.001);
      expect(mid[0], type).toBeCloseTo(0, 2);
      expect(columnTop(mid), type).toBeGreaterThan(0.45);
      expect(silhouetteColumn(s, 0.6), type).toEqual([]);
    }
  });

  it('hangs the king’s cross arms clear of his cap', () => {
    const arm = silhouetteColumn(silhouetteOf(PieceType.King), 0.045);
    expect(arm.length).toBe(4);
    expect(arm[2]).toBeGreaterThan(0.79);
  });
});
