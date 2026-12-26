import { BufferAttribute, BufferGeometry, Matrix4 } from 'three';
import type { Matrix4 as Matrix4Type } from 'three';
import { PieceType } from '../../engine/pieces';
import { FRAME, MARGIN } from './palette';
import { wholePiece } from './occlusion';

// The plain numbers behind a piece's standing on its glass (standing.tsx):
// which sheet it stands over, its mirror image in that sheet, and the coarse
// lower part of a piece that the glass shows.

/** The glass's half-side: past it there is nothing to throw a shadow on or to mirror in. */
export const GLASS_HALF = FRAME.half + MARGIN;

/** How far a foot may dip under a sheet (a king rocking on his rim) and still stand on it. */
const DIP = 0.08;

/**
 * The height of the glass under a foot at height `y`: the highest sheet not
 * above it, or null below them all. A piece gliding between levels leaves
 * one sheet and comes over the next.
 */
export const glassUnder = (y: number, levels: readonly number[] = FRAME.levelY): number | null => {
  let under: number | null = null;
  for (const level of levels) if (level <= y + DIP) under = level;
  return under;
};

/**
 * `body`'s matrix mirrored in the level plane at height `plane`, into `out`:
 * where the piece's image stands in the glass under it, whatever its lift,
 * glide or fall (all of them are in its matrix). It turns the piece's faces
 * inside out, which three.js reads off its determinant.
 */
export const mirrorIn = (plane: number, body: Matrix4Type, out: Matrix4Type): Matrix4Type => {
  out.copy(body);
  const e = out.elements;
  for (const i of [1, 5, 9]) e[i] = -e[i];
  e[13] = 2 * plane - e[13];
  return out;
};

/** The share of a piece's height its image shows: it has faded out by there (standing.tsx). */
export const MIRRORED_SHARE = 0.62;
/** The image's detail (piece units): its vertices are gathered into cells this wide. */
const COARSE = 0.032;

/**
 * The lower `share` of a geometry, coarsened for its reflection: the same
 * vertices (its attributes are shared, never copied), indexed by one vertex
 * for each small cell of them, the triangles that collapse left out. Vertices
 * of different parts, or whose normals face different ways, never share a
 * cell, so hard edges and the foot's band stay crisp. The image is dim and
 * seen from above, and a piece's vertices are what it costs to draw.
 */
export const coarseLower = (g: BufferGeometry, share: number, cell = COARSE): BufferGeometry => {
  const p = g.getAttribute('position');
  const n = g.getAttribute('normal');
  const uv = g.getAttribute('uv');
  const index = g.index;
  let top = 0;
  for (let i = 0; i < p.count; i++) top = Math.max(top, p.getY(i));
  const cut = top * share;
  const cells = new Map<string, number>();
  const stand = new Int32Array(p.count).fill(-1);
  const standIn = (i: number) => {
    if (stand[i] >= 0) return stand[i];
    const key = [
      Math.round(p.getX(i) / cell),
      Math.round(p.getY(i) / cell),
      Math.round(p.getZ(i) / cell),
      Math.round(n.getX(i)),
      Math.round(n.getY(i)),
      Math.round(n.getZ(i)),
      uv ? Math.round(uv.getY(i)) : 0,
    ].join();
    const first = cells.get(key) ?? i;
    cells.set(key, first);
    return (stand[i] = first);
  };
  const at = (k: number) => (index ? index.getX(k) : k);
  const out: number[] = [];
  const count = index ? index.count : p.count;
  for (let t = 0; t + 2 < count; t += 3) {
    const [a, b, c] = [at(t), at(t + 1), at(t + 2)];
    if (Math.min(p.getY(a), p.getY(b), p.getY(c)) > cut) continue;
    const [x, y, z] = [standIn(a), standIn(b), standIn(c)];
    if (x !== y && y !== z && z !== x) out.push(x, y, z);
  }
  const coarse = new BufferGeometry();
  for (const name of ['position', 'normal', 'uv']) {
    const a = g.getAttribute(name);
    if (a) coarse.setAttribute(name, a);
  }
  coarse.setIndex(new BufferAttribute(new Uint32Array(out), 1));
  return coarse;
};

const mirrored: Partial<Record<PieceType, BufferGeometry>> = {};

/** What the glass shows of a piece: built the first time it is drawn, shared by every one. */
export const mirroredPiece = (type: PieceType): BufferGeometry =>
  (mirrored[type] ??= coarseLower(wholePiece(type), MIRRORED_SHARE));

/** The identity, for a body with no parent (a test's). */
export const IDENTITY = new Matrix4();
