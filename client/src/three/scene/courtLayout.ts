import { BufferAttribute, BufferGeometry } from 'three';
import { GROUND_Y } from './palette';

// The tower's shade at a vertex (mask.ts), as the court's meshes take it
export { SHADE_AT_VERTEX } from './mask';

// The court's plan (court.tsx): where the inlay's rings and spokes run and
// where the stepping stones lie (its paving is courtPaving.ts). Plain
// numbers, in the garden's frame before it turns for Black (gardenTurn),
// shared by the shaders (as constants and uniforms) and the tests.

/** Where the court's detail starts (round the tower's foot) and where it has gone. */
export const COURT_SPAN = { inner: [2.5, 7.5], outer: [21, 29] } as const;

/** The inlay: its rings' radii, and the spokes between them. */
export const INLAY = {
  inner: 10,
  /** Whole, midway between two stepping stones where the path crosses it (STONES). */
  outer: 15.5,
} as const;

/** The eight ways a knight jumps, as unit vectors: the inlay's spokes. */
export const KNIGHT_WAYS: [number, number][] = [
  [2, 1],
  [1, 2],
  [-1, 2],
  [-2, 1],
  [-2, -1],
  [-1, -2],
  [1, -2],
  [2, -1],
].map(([x, z]) => [x / Math.hypot(x, z), z / Math.hypot(x, z)]);

/** Half the side of a stepping stone. */
export const STONE_HALF = 0.72;
/**
 * The stepping stones: from just outside the inlay's inner ring out to the
 * colossal board's edge along -x, each a knight's jump from the last (two
 * along, one across), touching neither of the inlay's rings, and on along
 * the board's centre line between the two knights (a4, a5), which face each
 * other across the path.
 */
export const STONES: [number, number][] = Array.from({ length: 6 }, (_, i) => [
  -13.5 - 4 * i,
  i % 2 ? -1 : 1,
]);

/**
 * The stepping stones as quads lying on the ground, each with its own
 * coordinates, in world units from the stone's middle (court.tsx draws them
 * in one pass, so only their own pixels pay for them).
 */
export const stonesGeometry = () => {
  const pos: number[] = [];
  const local: number[] = [];
  const index: number[] = [];
  const half = STONE_HALF + 0.25;
  for (const [cx, cz] of STONES) {
    const base = pos.length / 3;
    for (const [u, v] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ]) {
      pos.push(cx + u * half, GROUND_Y, cz + v * half);
      local.push(u * half, v * half);
    }
    index.push(base, base + 2, base + 1, base, base + 3, base + 2);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('aLocal', new BufferAttribute(new Float32Array(local), 2));
  g.setIndex(index);
  return g;
};
