import { useMemo } from 'react';
import {
  AddEquation,
  BufferAttribute,
  BufferGeometry,
  Color,
  CustomBlending,
  OneFactor,
  OneMinusSrcAlphaFactor,
  ShaderMaterial,
} from 'three';
import { PieceType } from '../../engine/pieces';
import { noRaycast } from '../noRaycast';
import { useDisposeOnUnmount } from './dispose';
import { knightSlices } from './knightSilhouette';
import { SHADE_AT_VERTEX, shadeUniforms } from './mask';
import { GROUND_Y, PALETTE } from './palette';
import { MOON_GLOW } from './skyColor';
import { knightBaseRight, sculptureOf, simplify } from './sculptures';
import type { P2 } from './sculptures';
import { facingOf } from './sculptureStrokes';
import { GARDEN, gardenDim, gardenTurn, gardenWhole, SCALE, WHOLE_SLOTS } from './stage';
import { TOWER_SHEEN, towerLight } from './towerLight';

// The bodies of the garden's giants: under its neon every sculpture is a
// solid of dark glass, turned (the knight's head: carved) to the very
// outline its tube follows, so it stands on the board as a thing with a
// front and a back and not a drawing in the air. It is one smooth body from
// foot to crown: a rim of the pale night along its edges, a faint moonlit
// side, and on the side that faces the tower one soft upright sheen of the
// tower's light, rose at its foot to blue at its crown.
//
// The solids are coarse (a few rows of a few sides) and their edges are
// never seen: the light on them comes not from their facets but from a
// normal that is a smooth function of the point (round the axis, leaning
// with a much blurred outline), so no collar, ledge or jaw ever breaks the
// sheen into bands. The tube is drawn round them. All twelve are one mesh,
// one draw, laid over the garden behind them (premultiplied: a cover and a
// light) before any tube is drawn. They write no depth, like all the garden;
// only their near sides are drawn, so a solid never shows its own far wall.
// They sink into the tower's shade with their tubes, which is to say they
// fade: what is behind shows through and nothing is lit.

/** Sides round a turned body, and round a slice of a knight's head. */
const SIDES = 18;
/** How far inside its tube a body stands (a share of its width). */
const INSET = 0.985;
/** How far a turned body may stray from its outline (piece units), and every how many of a knight's slices is a row. */
const STRAY = 0.006;
const SLICES = 4;
/** How far up and down the outline is blurred for the light's normals (piece units). */
const BLUR = 0.09;
/** How much of what lies behind it the glass covers. */
const COVER = 0.78;
/** Draw order: over the ground and its reflections, under every tube (-870). */
export const BODY_ORDER = -875;

/** One row of a solid: its height and its points round it (x along its facing, z across). */
interface Row {
  y: number;
  ring: P2[];
}

/** The sides' angles, as points of the unit circle. */
const ROUND = Array.from({ length: SIDES }, (_, k): P2 => {
  const a = (k / SIDES) * Math.PI * 2;
  return [Math.cos(a), Math.sin(a)];
});

/** The right side of a sculpture's outline, from its foot up (piece units). */
const profileOf = (type: PieceType): P2[] => {
  if (type === PieceType.Knight) return knightBaseRight();
  // The queen's sides are drawn apart from her coronet, whose points stay the tube's
  const { outlines } = sculptureOf(type, true);
  const side = type === PieceType.Queen ? outlines[2].points : outlines[0].points;
  const right = side.filter(([x]) => x >= 0);
  return right[0][1] > right[right.length - 1][1] ? right.slice().reverse() : right;
};

const turned = (type: PieceType): Row[] =>
  simplify(profileOf(type), STRAY).map(([r, y]) => ({
    y,
    ring: ROUND.map(([c, s]): P2 => [c * r * INSET, s * r * INSET]),
  }));

/** The knight's head above its collar: every few of its slices, as deep as each is thick. */
const knightRows = (): Row[] => {
  // Its ears stay the tube's: up to the last slice of the head itself
  const slices = knightSlices().filter(({ parts }) => parts.length > 0);
  const rows: Row[] = [];
  for (let at = 0; at < slices.length + SLICES - 1; at += SLICES) {
    const { y, parts } = slices[Math.min(at, slices.length - 1)];
    const lo = Math.min(...parts.map((p) => p.x[0]));
    const hi = Math.max(...parts.map((p) => p.x[p.x.length - 1]));
    const depth = (x: number) => {
      for (const p of parts) {
        const n = p.x.length;
        if (x < p.x[0] || x > p.x[n - 1]) continue;
        let i = 1;
        while (i < n - 1 && p.x[i] < x) i++;
        const t = (x - p.x[i - 1]) / (p.x[i] - p.x[i - 1] || 1);
        return p.z[i - 1] + (p.z[i] - p.z[i - 1]) * t;
      }
      return 0;
    };
    const mid = (lo + hi) / 2;
    const half = ((hi - lo) / 2) * INSET;
    rows.push({
      y,
      ring: ROUND.map(([c, s]): P2 => {
        const x = mid + c * half;
        return [x, Math.sign(s) * depth(x) * INSET];
      }),
    });
  }
  return rows;
};

/** A sculpture's solid as rows from its foot up (piece units). */
export const bodyRows = (type: PieceType): Row[] =>
  type === PieceType.Knight ? [...turned(type), ...knightRows()] : turned(type);

/** A solid about its own axis (piece units): its points and the light's normals, three numbers each, row by row. */
interface Solid {
  rows: number;
  points: Float64Array;
  normals: Float64Array;
}

/** The knight's head as the light sees it: round a spine leaning forward as it rises, deeper than it is thick. */
const HEAD = { deep: 0.17, thick: 0.1, lean: 0.12, from: 0.17 } as const;

const solidOf = (type: PieceType): Solid => {
  const rows = bodyRows(type);
  const points = new Float64Array(rows.length * SIDES * 3);
  const normals = new Float64Array(points.length);
  // The outline much blurred: how wide the body is about a height, and so
  // how its side leans there
  const wide = rows.map(({ ring }) => Math.hypot(ring[0][0], ring[0][1]));
  const about = (y: number) => {
    let sum = 0;
    let weight = 1e-9;
    for (let k = 1; k < rows.length; k++) {
      const d = (y - (rows[k].y + rows[k - 1].y) / 2) / BLUR;
      const w = Math.exp(-d * d) * (Math.abs(rows[k].y - rows[k - 1].y) + 1e-4);
      sum += (w * (wide[k] + wide[k - 1])) / 2;
      weight += w;
    }
    return sum / weight;
  };
  rows.forEach(({ y, ring }, j) => {
    const lean = (about(y - 0.02) - about(y + 0.02)) / 0.04;
    // Round its axis; a knight's head, above its collar, round its spine
    const head = type === PieceType.Knight ? Math.min(Math.max((y - 0.12) / 0.14, 0), 1) : 0;
    const spine = HEAD.lean * Math.max(y - HEAD.from, 0) * head;
    ring.forEach(([x, z], i) => {
      const k = (j * SIDES + i) * 3;
      points.set([x, y, z], k);
      const nx = ROUND[i][0] * (1 - head) + ((x - spine) / HEAD.deep) * head;
      const nz = ROUND[i][1] * (1 - head) + (z / HEAD.thick) * head;
      const ny = lean * (1 - head) + 0.15 * head;
      const l = Math.hypot(nx, ny, nz);
      // Never a zero normal, which the shader would normalise to nothing at all
      normals.set(l < 1e-6 ? [0, 1, 0] : [nx / l, ny / l, nz / l], k);
    });
  });
  return { rows: rows.length, points, normals };
};

/**
 * Every body in one mesh, in the world before the garden turns for Black:
 * its points about its foot (`position`), its normals, its foot (`aAnchor`)
 * and its slot (`aSculpt`, gardenWhole's). Each type is worked out once and
 * set down facing as its sculpture does.
 */
export const bodyGeometry = (places = GARDEN, scale = SCALE): BufferGeometry => {
  const built = new Map<PieceType, Solid>();
  for (const { type } of places) if (!built.has(type)) built.set(type, solidOf(type));
  const count = places.reduce((n, { type }) => n + built.get(type)!.rows * SIDES, 0);
  const position = new Float32Array(count * 3);
  const normal = new Float32Array(count * 3);
  const anchor = new Float32Array(count * 3);
  const sculpt = new Float32Array(count);
  const index: number[] = [];
  let first = 0;
  places.forEach((place, slot) => {
    const { rows, points, normals } = built.get(place.type)!;
    const [fx, fz] = facingOf(place);
    const n = rows * SIDES;
    for (let k = 0; k < n; k++) {
      const [from, to] = [k * 3, (first + k) * 3];
      const [x, z, nx, nz] = [points[from], points[from + 2], normals[from], normals[from + 2]];
      position[to] = (x * fx - z * fz) * scale;
      position[to + 1] = points[from + 1] * scale;
      position[to + 2] = (x * fz + z * fx) * scale;
      normal[to] = nx * fx - nz * fz;
      normal[to + 1] = normals[from + 1];
      normal[to + 2] = nx * fz + nz * fx;
      anchor.set(place.at, to);
      sculpt[first + k] = slot;
    }
    for (let j = 0; j + 1 < rows; j++)
      for (let i = 0; i < SIDES; i++) {
        const a = first + j * SIDES + i;
        const b = first + j * SIDES + ((i + 1) % SIDES);
        index.push(a, a + SIDES, b, b, a + SIDES, b + SIDES);
      }
    // Its top closed with a fan
    const top = first + (rows - 1) * SIDES;
    for (let i = 1; i + 1 < SIDES; i++) index.push(top, top + i + 1, top + i);
    first += n;
  });
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(position, 3));
  g.setAttribute('normal', new BufferAttribute(normal, 3));
  g.setAttribute('aAnchor', new BufferAttribute(anchor, 3));
  g.setAttribute('aSculpt', new BufferAttribute(sculpt, 1));
  g.setIndex(index);
  return g;
};

const f = (x: number) => (Number.isInteger(x) ? x.toFixed(1) : String(+x.toPrecision(6)));

/** The black glass (in the opaque list, like all the garden: backdropCache.tsx). */
export const bodyMaterial = () =>
  new ShaderMaterial({
    depthWrite: false,
    // Premultiplied: covers what is behind it, and adds its own light
    blending: CustomBlending,
    blendEquation: AddEquation,
    blendSrc: OneFactor,
    blendDst: OneMinusSrcAlphaFactor,
    uniforms: {
      uGround: { value: new Color(PALETTE.ground) },
      uMist: { value: new Color(PALETTE.mist) },
      uLevelLight: towerLight,
      uDim: gardenDim,
      uTurn: gardenTurn,
      uWhole: gardenWhole,
      ...shadeUniforms(),
    },
    vertexShader: /* glsl */ `
      uniform float uTurn;
      uniform float uDim;
      uniform float uWhole[${WHOLE_SLOTS}];
      attribute vec3 aAnchor;
      attribute float aSculpt;
      varying vec3 vWorld;
      varying vec3 vNormal;
      varying float vLit;
      ${SHADE_AT_VERTEX}
      void main() {
        // Turned about for Black, as the board is
        vec3 about = vec3(uTurn, 1.0, uTurn);
        vWorld = (aAnchor + position) * about;
        vNormal = normal * about;
        gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
        vLit = uWhole[int(aSculpt + 0.5)] * uDim * (1.0 - shadeOfClip(gl_Position));
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uGround;
      uniform vec3 uMist;
      varying vec3 vWorld;
      varying vec3 vNormal;
      varying float vLit;
      ${MOON_GLOW}
      ${TOWER_SHEEN}
      void main() {
        if (vLit < 0.003) discard;
        vec3 view = normalize(vWorld - cameraPosition);
        vec3 n = normalize(vNormal);
        float edge = 1.0 - clamp(-dot(view, n), 0.0, 1.0);
        float rim = edge * edge * edge;
        float up = vWorld.y - ${f(GROUND_Y)};
        // Dark glass: the haze behind it seen dimly through, more of it in
        // the thin of its sides, the pale night along its rim
        vec3 col = uGround + uMist * (0.012 + 0.03 * edge + 0.2 * rim);
        // The side toward the moon, faintly
        float moon = max(dot(n.xz, MOON_DIR.xz) * 0.6 + 0.4, 0.0);
        col += uMist * moon * moon * 0.035;
        // The tower's light, one sheen up the side that faces it
        col += towerSheen(vWorld, view, n, up * ${f(1 / (SCALE * 0.8))}) * (1.0 + 2.0 * rim);
        // Mist round its foot, lit by its own rings: the glass rises out of it
        col += uMist * 0.05 * exp(-up * 0.8);
        float cover = ${f(COVER)} * vLit * smoothstep(-0.2, 1.4, up);
        vec3 shown = linearToOutputTexel(vec4(col, 1.0)).rgb;
        gl_FragColor = vec4(shown * cover, cover);
      }`,
  });

/** The giants' bodies. */
export const SculptureBodies = () => {
  const parts = useMemo(() => ({ geometry: bodyGeometry(), material: bodyMaterial() }), []);
  useDisposeOnUnmount(parts);
  return (
    <mesh
      name="sculpture-bodies"
      geometry={parts.geometry}
      material={parts.material}
      renderOrder={BODY_ORDER}
      frustumCulled={false}
      raycast={noRaycast}
    />
  );
};
