import { BufferAttribute, BufferGeometry } from 'three';
import { BLACK_LOOK, WHITE_LOOK } from './horizonSkyline';

// The ruined arcade (horizon.tsx draws it): a colonnade that once ringed the
// whole plain, its round arches standing in broken lengths between the
// giants and the hills, dark against the mist with the moon on whatever
// faces it. From each seat's opening view a length stands to either side of
// the tower and none behind it, so the tower stands in the gap as in a
// gateway; on the left, a square tower with a battlement rises out of it
// beside the moon. Its walls run round the plain at one radius, every length
// a row of bays; a bay may keep its arch, half of it, or only its piers.
// Pure geometry (no WebGL), in the garden's frame before the seat's turn,
// its foot at y = 0.

const DEG = Math.PI / 180;

/** The wall: how far out it stands, how thick, and one bay along it (world units). */
export const RUIN = {
  radius: 108,
  thick: 1.7,
  bay: 4.9,
  pier: 1.25,
  /** Where an arch springs from its piers, and the top of a whole wall. */
  spring: 3.6,
  wall: 6.9,
  /** The square tower: its width and height, and its merlons'. */
  tower: 3.5,
  height: 9.4,
  merlon: 0.9,
} as const;

/**
 * A length of the arcade: where it starts (degrees round the plain) and its
 * bays, one letter each, on from there: `A` a whole arch, `L` and `R` the
 * half of one that still hangs from its left or right pier (always one a
 * whole arch stands on, so no pier is left holding half an arch alone), `P`
 * piers alone, `T` the square tower. The pier between two bays is as tall as the
 * taller of them needs.
 */
interface Length {
  from: number;
  bays: string;
}

/** The lengths each seat sees from its opening view, from its line of sight on round. */
const beside = (look: number): Length[] => [
  { from: look + 1, bays: 'RAAAAAATAAL' },
  { from: look - 27, bays: 'RAALRAAL' },
];

export const RUINS: readonly Length[] = [
  ...beside(WHITE_LOOK),
  ...beside(BLACK_LOOK),
  // The sides of the world, further gone
  { from: 62, bays: 'RAALP' },
  { from: 100, bays: 'PRAATAAL' },
  { from: 246, bays: 'RAALPRAL' },
  { from: 290, bays: 'RAAAALP' },
];

/** Steps along half an arch. */
const STEPS = 6;

/**
 * The arcade's faces as triangles: positions (y up from the ground), each
 * corner's normal, and whether it is the reflection the wet plain gives
 * back (the walls' fronts alone).
 */
export const ruinsGeometry = () => {
  const pos: number[] = [];
  const normal: number[] = [];
  const mirror: number[] = [];
  const index: number[] = [];
  const { radius, thick, bay, pier, spring, wall, tower, height, merlon } = RUIN;
  let start = 0;
  // A point s along the wall and `back` into its thickness
  const at = (s: number, y: number, back: number): [number, number, number] => {
    const a = start + s / radius;
    return [Math.sin(a) * (radius + back), y, Math.cos(a) * (radius + back)];
  };
  type Corner = [s: number, y: number, back: number];
  const face = (
    corners: [Corner, Corner, Corner, Corner],
    n: [along: number, up: number, out: number],
    twin = false,
  ) => {
    for (const m of twin ? [0, 1] : [0]) {
      const b = pos.length / 3;
      for (const [s, y, back] of corners) {
        pos.push(...at(s, y, back));
        const a = start + s / radius;
        // Along the wall, up, and out from the plain's middle, in the world
        normal.push(
          Math.cos(a) * n[0] + Math.sin(a) * n[2],
          n[1],
          -Math.sin(a) * n[0] + Math.cos(a) * n[2],
        );
        mirror.push(m);
      }
      index.push(b, b + 1, b + 2, b, b + 2, b + 3);
    }
  };
  /** A wall's front from s0 to s1, its foot and top at each end, with its top face. */
  const front = (s0: number, s1: number, lo0: number, lo1: number, hi0: number, hi1: number) => {
    face(
      [
        [s0, lo0, 0],
        [s1, lo1, 0],
        [s1, hi1, 0],
        [s0, hi0, 0],
      ],
      [0, 0, -1],
      true,
    );
    face(
      [
        [s0, hi0, 0],
        [s1, hi1, 0],
        [s1, hi1, thick],
        [s0, hi0, thick],
      ],
      [0, 1, 0],
    );
  };
  /** The two sides of a pier or an end of wall, seen through the openings beside it. */
  const sides = (s0: number, s1: number, lo: number, hi: number) => {
    face(
      [
        [s0, lo, 0],
        [s0, lo, thick],
        [s0, hi, thick],
        [s0, hi, 0],
      ],
      [-1, 0, 0],
    );
    face(
      [
        [s1, lo, 0],
        [s1, lo, thick],
        [s1, hi, thick],
        [s1, hi, 0],
      ],
      [1, 0, 0],
    );
  };

  // A bay's kind says how tall the piers at its two ends must stand
  const needs = (kind: string | undefined, end: 'left' | 'right') => {
    if (kind === 'A' || kind === 'T') return wall;
    // (the far pier of a broken bay is gone: a lone stump reads as nothing)
    if (kind === 'L') return end === 'left' ? wall : 0;
    if (kind === 'R') return end === 'right' ? wall : 0;
    return kind === 'P' ? spring + 0.6 : 0;
  };

  for (const { from, bays } of RUINS) {
    start = from * DEG;
    const half = (bay - pier) / 2;
    for (let i = 0; i <= bays.length; i++) {
      // The pier before bay i, broken off a little aslant where no wall holds it
      const s = i * bay;
      const top = Math.max(needs(bays[i - 1], 'right'), needs(bays[i], 'left'));
      const whole = top >= wall;
      const slant = whole ? 0 : 0.4 * (i % 2 ? 1 : -1);
      if (top > 0 && bays[i - 1] !== 'T' && bays[i] !== 'T') {
        front(s - pier / 2, s + pier / 2, 0, 0, top - slant, top + slant);
        sides(s - pier / 2, s + pier / 2, 0, top - Math.abs(slant));
      }
      const kind = bays[i];
      if (kind === 'T') {
        // The square tower, filling its bay between two piers of its own
        const mid = s + bay / 2;
        const s0 = mid - tower / 2;
        const s1 = mid + tower / 2;
        front(s - pier / 2, s0, 0, 0, wall, wall);
        front(s1, s + bay + pier / 2, 0, 0, wall, wall);
        face(
          [
            [s0, 0, -0.6],
            [s1, 0, -0.6],
            [s1, height, -0.6],
            [s0, height, -0.6],
          ],
          [0, 0, -1],
          true,
        );
        face(
          [
            [s0, height, -0.6],
            [s1, height, -0.6],
            [s1, height, 2.2],
            [s0, height, 2.2],
          ],
          [0, 1, 0],
        );
        face(
          [
            [s0, 0, -0.6],
            [s0, 0, 2.2],
            [s0, height, 2.2],
            [s0, height, -0.6],
          ],
          [-1, 0, 0],
        );
        face(
          [
            [s1, 0, -0.6],
            [s1, 0, 2.2],
            [s1, height, 2.2],
            [s1, height, -0.6],
          ],
          [1, 0, 0],
        );
        const w = tower / 5 + 0.12;
        for (const k of [-1, 0, 1]) {
          const m = mid + k * (tower / 2 + 0.25 - w / 2);
          face(
            [
              [m - w / 2, height - 0.02, -1],
              [m + w / 2, height - 0.02, -1],
              [m + w / 2, height + merlon, -1],
              [m - w / 2, height + merlon, -1],
            ],
            [0, 0, -1],
            true,
          );
          face(
            [
              [m + w / 2, height, -1],
              [m + w / 2, height, 0],
              [m + w / 2, height + merlon, 0],
              [m + w / 2, height + merlon, -1],
            ],
            [1, 0, 0],
          );
          face(
            [
              [m - w / 2, height, -1],
              [m - w / 2, height, 0],
              [m - w / 2, height + merlon, 0],
              [m - w / 2, height + merlon, -1],
            ],
            [-1, 0, 0],
          );
        }
        continue;
      }
      // Its arch, or the half still hanging: the wall over it in steps
      const mid = s + bay / 2;
      const over = (u: number) => spring + Math.sqrt(Math.max(1 - u * u, 0)) * half;
      const kept: [number, number][] =
        kind === 'A' ? [[-1, 1]] : kind === 'L' ? [[-1, -0.34]] : kind === 'R' ? [[0.42, 1]] : [];
      for (const [u0, u1] of kept) {
        const n = Math.max(2, Math.round(STEPS * (u1 - u0)));
        // Even steps round the arch, so its sides are as round as its crown
        const turn = (k: number) => {
          const a0 = Math.acos(u0);
          const a1 = Math.acos(u1);
          return Math.cos(a0 + ((a1 - a0) * k) / n);
        };
        // Broken, the wall steps down toward the gap, course by course
        const cap = (k: number) =>
          kind === 'A' ? wall : wall - 1.1 * ((kind === 'L' ? k : n - k) / n) ** 2;
        for (let k = 0; k < n; k++) {
          const [a, b] = [turn(k), turn(k + 1)];
          const [ya, yb] = [over(a), over(b)];
          const [sa, sb] = [mid + a * half, mid + b * half];
          front(sa, sb, ya, yb, cap(k), cap(k + 1));
          // Its underside
          const nu = (a + b) / 2;
          face(
            [
              [sa, ya, 0],
              [sb, yb, 0],
              [sb, yb, thick],
              [sa, ya, thick],
            ],
            [-nu, -Math.sqrt(1 - nu * nu), 0],
          );
        }
        if (kind !== 'A') {
          const u = kind === 'L' ? u1 : u0;
          const e = mid + u * half;
          sides(e, e, over(u), wall - 1.1);
        }
      }
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('normal', new BufferAttribute(new Float32Array(normal), 3));
  g.setAttribute('aMirror', new BufferAttribute(new Float32Array(mirror), 1));
  g.setIndex(index);
  return g;
};

/** Where the first tower's window burns: its azimuth (degrees), how far out, and how high. */
export const RUIN_WINDOW = (() => {
  const { from, bays } = RUINS[0];
  const s = (bays.indexOf('T') + 0.5) * RUIN.bay;
  return { azimuth: from + s / RUIN.radius / DEG, radius: RUIN.radius - 1.2, y: 7.6 };
})();
