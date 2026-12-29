import { BufferAttribute, BufferGeometry } from 'three';

// A piece drawn larger than its set was made for. The game's set is turned
// with 24 sides, plenty for a piece forty pixels tall; the lobby's kings are
// drawn at three hundred, where the corners of their feet show. Their turned
// shells get more sides here, worked out from the shells themselves: a new
// vertex between two of a ring lies on the same circle, and carries what they
// carry (the baked occlusion among it), so nothing more is stored or baked.

/** One turned shell of a merged geometry: a grid of `rows` rings of `sides` + 1 vertices. */
interface Shell {
  first: number;
  sides: number;
  rows: number;
}

/**
 * The turned shell whose quads begin at `at` in the index, as gridSurface
 * (mesh.ts) lays one down, or null for anything else (the king's cross).
 */
const shellAt = (index: ArrayLike<number>, at: number): Shell | null => {
  const first = index[at];
  const stride = index[at + 1] - first;
  if (stride < 4 || index[at + 2] !== first + 1 || index[at + 5] !== first + stride + 1)
    return null;
  const sides = stride - 1;
  let quads = 0;
  for (
    let a = at;
    a < index.length && index[a] === first + quads * stride && index[a + 1] - index[a] === stride;
    a += sides * 6
  )
    quads++;
  return { first, sides, rows: quads + 1 };
};

/**
 * `source` with every turned shell of fewer than `enough` sides given
 * `times` as many, and all else as it was. The source is left alone.
 */
export const roundTurned = (
  source: BufferGeometry,
  times: number,
  enough: number,
): BufferGeometry => {
  const index = source.index!.array;
  const from = ['position', 'normal', 'uv'].map(
    (name) => source.getAttribute(name).array as Float32Array,
  );
  const [position, normal, uv]: number[][] = [[], [], []];
  const out: number[] = [];
  const copy = (v: number) => {
    position.push(...from[0].subarray(v * 3, v * 3 + 3));
    normal.push(...from[1].subarray(v * 3, v * 3 + 3));
    uv.push(...from[2].subarray(v * 2, v * 2 + 2));
  };
  /** A vector `t` of the way round the axis from vertex `a`'s to `b`'s, its length and height between theirs. */
  const between = (data: Float32Array, a: number, b: number, t: number) => {
    const [ax, ay, az] = data.subarray(a * 3, a * 3 + 3);
    const [bx, by, bz] = data.subarray(b * 3, b * 3 + 3);
    const x = ax + (bx - ax) * t;
    const z = az + (bz - az) * t;
    const flat = Math.hypot(x, z);
    const k = flat > 1e-9 ? (Math.hypot(ax, az) * (1 - t) + Math.hypot(bx, bz) * t) / flat : 1;
    return [x * k, ay + (by - ay) * t, z * k];
  };
  let at = 0;
  while (at < index.length) {
    const base = position.length / 3;
    const shell = shellAt(index, at);
    if (!shell || shell.sides >= enough) {
      // Its vertices follow one another: a shell's rows, or a loose triangle's three
      const count = shell ? shell.rows * (shell.sides + 1) : 3;
      const corners = shell ? (shell.rows - 1) * shell.sides * 6 : 3;
      const first = shell ? shell.first : index[at];
      for (let v = 0; v < count; v++) copy(first + v);
      for (let k = 0; k < corners; k++) out.push(base + index[at + k] - first);
      at += corners;
      continue;
    }
    const { first, sides, rows } = shell;
    const stride = sides * times + 1;
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < stride; i++) {
        const a = first + j * (sides + 1) + Math.floor(i / times);
        const t = (i % times) / times;
        if (t === 0) {
          copy(a);
          continue;
        }
        position.push(...between(from[0], a, a + 1, t));
        normal.push(...between(from[1], a, a + 1, t));
        // (the occlusion between theirs; the part is one shell's, the same all over)
        uv.push(from[2][a * 2] * (1 - t) + from[2][a * 2 + 2] * t, from[2][a * 2 + 1]);
      }
    for (let j = 0; j < rows - 1; j++)
      for (let i = 0; i < stride - 1; i++) {
        const a = base + j * stride + i;
        out.push(a, a + stride, a + 1, a + 1, a + stride, a + stride + 1);
      }
    at += (rows - 1) * sides * 6;
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(Float32Array.from(position), 3));
  g.setAttribute('normal', new BufferAttribute(Float32Array.from(normal), 3));
  g.setAttribute('uv', new BufferAttribute(Float32Array.from(uv), 2));
  g.setIndex(new BufferAttribute(Uint16Array.from(out), 1));
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
};
