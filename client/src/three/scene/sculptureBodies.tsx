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
import { KNIGHT_COLLAR_TOP, knightBaseRight, outlineWidthAt, silhouetteOf } from './sculptures';
import type { P2 } from './sculptures';
import { facingOf } from './sculptureStrokes';
import { GARDEN, gardenDim, gardenTurn, gardenWhole, SCALE, WHOLE_SLOTS } from './stage';
import { TOWER_SEEN, towerLight } from './towerLight';

// The bodies of the garden's giants: under its neon every sculpture is a
// solid of black glass, turned (the knight's head: carved) to the very
// outline its tube follows, so it stands on the board as a thing with a
// front and a back and not a drawing in the air. Black glass has no colour
// of its own: all there is to see of it is what it covers (the board's lines
// and the mist behind it) and what it gives back at a glance: the pale night
// along its edges, the moon, and the tower, whose five levels lie across it
// as five short bars of coloured light, on the side that faces them.
//
// The solids are coarse (a few rows of a few sides): their edges are never
// seen, only the light on them, and the tube is drawn round them. All twelve
// are one mesh, one draw, laid over the garden behind them (premultiplied:
// a cover and a light) before any tube is drawn. They write no depth, like
// all the garden; only their near sides are drawn, so a solid never shows
// its own far wall. They sink into the tower's shade with their tubes, which
// is to say they fade: what is behind shows through and nothing is lit.

/** Sides round a turned body, and round a slice of a knight's head. */
const SIDES = 22;
/** How far inside its tube a body stands (a share of its width). */
const INSET = 0.985;
/** How much of what lies behind it the glass covers. */
const COVER = 0.82;
/** Draw order: over the ground and its reflections, under every tube (-870). */
export const BODY_ORDER = -875;

/** One row of a solid: its height and its points round it (x along its facing, z across). */
interface Row {
  y: number;
  ring: P2[];
}

const ringOf = (r: number): P2[] =>
  Array.from({ length: SIDES }, (_, k) => {
    const a = (k / SIDES) * Math.PI * 2;
    return [Math.cos(a) * r, Math.sin(a) * r];
  });

/** Turned rows from an outline: at each height that matters, as wide as the outline there. */
const turned = (outline: readonly P2[], top: number, step: number): Row[] => {
  const heights = outline
    .map(([, y]) => y)
    .filter((y) => y <= top)
    .sort((a, b) => a - b);
  const rows: Row[] = [];
  let last = { y: -Infinity, r: 0 };
  for (const y of heights) {
    if (y - last.y < step / 6 && y !== heights[heights.length - 1]) continue;
    const r = outlineWidthAt(outline, y);
    // A row where the outline has moved far enough from the last
    if (Math.hypot(y - last.y, r - last.r) < step && y !== heights[heights.length - 1]) continue;
    rows.push({ y, ring: ringOf(r * INSET) });
    last = { y, r };
  }
  return rows;
};

/** The knight's head above its collar: every few of its slices, as deep as each is thick. */
const knightRows = (): Row[] => {
  const slices = knightSlices();
  const rows: Row[] = [];
  for (let k = 0; k < slices.length; k += 5) {
    const { y, parts } = slices[k];
    if (parts.length === 0) continue;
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
      ring: Array.from({ length: SIDES }, (_, i): P2 => {
        const a = (i / SIDES) * Math.PI * 2;
        const x = mid + Math.cos(a) * half;
        return [x, Math.sign(Math.sin(a)) * depth(x) * INSET];
      }),
    });
  }
  return rows;
};

/** A sculpture's solid as rows from its foot up (piece units). */
export const bodyRows = (type: PieceType): Row[] => {
  if (type === PieceType.Knight) {
    const right = knightBaseRight();
    return [...turned(right, KNIGHT_COLLAR_TOP, 0.012), ...knightRows()];
  }
  const outline = silhouetteOf(type);
  return turned(outline, Math.max(...outline.map(([, y]) => y)), 0.02);
};

/** A solid about its own axis (piece units): its points and normals, three numbers each, row by row. */
interface Solid {
  rows: number;
  points: Float64Array;
  normals: Float64Array;
}

const solidOf = (type: PieceType): Solid => {
  const rows = bodyRows(type);
  const points = new Float64Array(rows.length * SIDES * 3);
  rows.forEach(({ y, ring }, j) =>
    ring.forEach(([x, z], i) => points.set([x, y, z], (j * SIDES + i) * 3)),
  );
  const normals = new Float64Array(points.length);
  const last = rows.length - 1;
  for (let j = 0; j <= last; j++)
    for (let i = 0; i < SIDES; i++) {
      // The surface's normal from its neighbours round it and up it
      const a = (j * SIDES + ((i + 1) % SIDES)) * 3;
      const b = (j * SIDES + ((i + SIDES - 1) % SIDES)) * 3;
      const c = (Math.min(j + 1, last) * SIDES + i) * 3;
      const d = (Math.max(j - 1, 0) * SIDES + i) * 3;
      const ux = points[a] - points[b];
      const uy = points[a + 1] - points[b + 1];
      const uz = points[a + 2] - points[b + 2];
      const vx = points[c] - points[d];
      const vy = points[c + 1] - points[d + 1];
      const vz = points[c + 2] - points[d + 2];
      const x = vy * uz - vz * uy;
      const y = vz * ux - vx * uz;
      const z = vx * uy - vy * ux;
      const l = Math.hypot(x, y, z);
      const k = (j * SIDES + i) * 3;
      // A row on the axis has no way round: it faces up (never a zero
      // normal, which the shader would normalise to nothing at all)
      if (l < 1e-9) normals[k + 1] = 1;
      else {
        normals[k] = x / l;
        normals[k + 1] = y / l;
        normals[k + 2] = z / l;
      }
    }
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
      uHorizon: { value: new Color(PALETTE.skyHorizon) },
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
      uniform vec3 uHorizon;
      uniform vec3 uGround;
      uniform vec3 uMist;
      varying vec3 vWorld;
      varying vec3 vNormal;
      varying float vLit;
      ${MOON_GLOW}
      ${TOWER_SEEN}
      void main() {
        if (vLit < 0.003) discard;
        vec3 view = normalize(vWorld - cameraPosition);
        vec3 n = normalize(vNormal);
        float facing = clamp(-dot(view, n), 0.0, 1.0);
        float edge = 1.0 - facing;
        float e2 = edge * edge;
        // Lacquered: brighter face on than glass alone, so its roundness shows
        float fresnel = 0.13 + 0.87 * e2 * edge;
        vec3 rd = reflect(view, n);
        // The night in it: pale along the horizon, the moon's glow, the dark
        // stone below
        float low = abs(rd.y);
        vec3 night = mix(uGround, uHorizon, step(0.0, rd.y))
          + uMist * (0.26 / (1.0 + low * low * 9.0) + moonGlow(rd) * 0.6) * (rd.y > 0.0 ? 1.0 : 0.45);
        vec3 col = uGround * 0.8 + night * fresnel
          + towerSeen(vWorld, rd) * (0.1 + 0.9 * fresnel);
        // Mist round its foot, lit by its own rings: the glass rises out of it
        float up = vWorld.y - ${f(GROUND_Y)};
        col += uMist * 0.035 * exp(-up * 0.9);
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
