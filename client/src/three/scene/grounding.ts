import { BufferGeometry, Float32BufferAttribute, Matrix4 } from 'three';
import type { Matrix4 as Matrix4Type } from 'three';
import { PieceType } from '../../engine/pieces';
import { FRAME, MARGIN } from './palette';
import { wholePiece } from './occlusion';

// The plain numbers behind a piece's standing on its glass (standing.tsx):
// which sheet it stands over, its mirror image in that sheet, and the coarse
// copy of a piece that the glass shows.

/** The glass's half-side: past it there is nothing to throw a shadow on or to mirror in. */
export const GLASS_HALF = FRAME.half + MARGIN;

/**
 * The share of the glass drawn over a piece that shows on it: a piece writes
 * this for its pixels' alpha (pieces.tsx), and the sheets (plates.tsx), drawn
 * after it, lay their light down by it. So a piece behind two sheets keeps
 * its own dark and light, where the night beside it takes the frost whole.
 */
export const THROUGH_GLASS = 0.3;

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

/**
 * GLSL: `sheetBefore(eye, at, k)`, whether level `k`'s glass lies between the
 * eye and a point (both in the tower's frame, at world height): 1 or 0, eased
 * over a pixel at the sheet's edge.
 */
export const SHEETS_GLSL = /* glsl */ `
  float sheetBefore(vec3 eye, vec3 at, int k) {
    float h = ${FRAME.levelY[0].toFixed(4)} + ${(FRAME.levelY[1] - FRAME.levelY[0]).toFixed(4)} * float(k);
    // (clear of the sheet the point itself lies on)
    float t = (h - eye.y) / (abs(at.y - eye.y) < 1e-4 ? 1e-4 : at.y - eye.y);
    vec2 q = abs(eye.xz + (at.xz - eye.xz) * t);
    float d = max(q.x, q.y) - ${GLASS_HALF.toFixed(4)};
    float w = max(fwidth(d), 1e-4);
    bool between = t > 0.0 && abs(h - at.y) > 0.1 && t < 1.0;
    return between ? 1.0 - smoothstep(-w, w, d) : 0.0;
  }`;

/** The image's detail (piece units): its vertices are gathered into cells this wide, finer than the lobby shows (wider ones break into facets there). */
export const COARSE = 0.014;

/** The share of a piece's height its image shows, fading to nothing by there: its head and cross never do. */
export const MIRRORED = 0.72;

/**
 * The lower `share` of a geometry, coarsened for its reflection: every vertex
 * moved to one place for each small cell of them, whatever its normal, so no
 * seam can open between faces, and the triangles that collapse left out.
 * Vertices facing different ways, or of different parts, stay apart, so hard
 * edges and the foot's band stay crisp. The image is dim and seen from above,
 * and a piece's vertices are what it costs to draw.
 */
export const coarse = (g: BufferGeometry, share = 1, cell = COARSE): BufferGeometry => {
  const p = g.getAttribute('position');
  const n = g.getAttribute('normal');
  const uv = g.getAttribute('uv');
  const { index } = g;
  /** Each cell's place: its first vertex's. */
  const places = new Map<string, number>();
  const place = new Int32Array(p.count);
  let top = 0;
  for (let i = 0; i < p.count; i++) {
    top = Math.max(top, p.getY(i));
    const at = [p.getX(i), p.getY(i), p.getZ(i)].map((v) => Math.round(v / cell)).join();
    const first = places.get(at) ?? i;
    places.set(at, first);
    place[i] = first;
  }
  const kept = new Map<string, number>();
  const position: number[] = [];
  const normal: number[] = [];
  const uvs: number[] = [];
  const vertex = (i: number) => {
    const facing = [n.getX(i), n.getY(i), n.getZ(i)].map((v) => Math.round(v * 1.5)).join();
    const key = `${place[i]}:${facing}:${Math.round(uv.getY(i))}`;
    let k = kept.get(key);
    if (k === undefined) {
      kept.set(key, (k = position.length / 3));
      position.push(p.getX(place[i]), p.getY(place[i]), p.getZ(place[i]));
      normal.push(n.getX(i), n.getY(i), n.getZ(i));
      uvs.push(uv.getX(i), uv.getY(i));
    }
    return k;
  };
  const out: number[] = [];
  const count = index ? index.count : p.count;
  for (let t = 0; t + 2 < count; t += 3) {
    const [a, b, c] = [t, t + 1, t + 2].map((k) => (index ? index.getX(k) : k));
    if (place[a] === place[b] || place[b] === place[c] || place[c] === place[a]) continue;
    if (Math.min(p.getY(place[a]), p.getY(place[b]), p.getY(place[c])) > top * share) continue;
    out.push(vertex(a), vertex(b), vertex(c));
  }
  const image = new BufferGeometry();
  image.setAttribute('position', new Float32BufferAttribute(position, 3));
  image.setAttribute('normal', new Float32BufferAttribute(normal, 3));
  image.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  image.setIndex(out);
  image.computeBoundingBox();
  // How tall the whole piece stands (its shadow's length, and where its image ends)
  image.userData.top = top;
  return image;
};

const mirrored: Partial<Record<PieceType, BufferGeometry>> = {};

/** What the glass shows of a piece: built the first time it is drawn, shared by every one. */
export const mirroredPiece = (type: PieceType): BufferGeometry =>
  (mirrored[type] ??= coarse(wholePiece(type), MIRRORED));

/** The radius of a piece's foot (piece units): the widest it stands, near the glass. */
export const footOf = (g: BufferGeometry): number => {
  const p = g.getAttribute('position');
  let foot = 0;
  for (let i = 0; i < p.count; i++)
    if (p.getY(i) < 0.06) foot = Math.max(foot, Math.hypot(p.getX(i), p.getZ(i)));
  return foot;
};

/** The identity, for a body with no parent (a test's). */
export const IDENTITY = new Matrix4();
