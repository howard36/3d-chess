import { Color } from 'three';
import type { IUniform, ShaderMaterial, WebGLRenderer } from 'three';
import { GRID_SIZE } from '../layout';
import { FOCUS_LIGHT, OPEN, STEP_BACK } from './focus';
import { GRID_LINES } from './gridLines';
import { FRAME, LEVEL_COLORS, MARGIN } from './palette';
import { lookUniforms } from './look';
import { LINE_WIDTH, SQUARES } from './squares';

// The boards before a piece, seen over it. A board is drawn beneath every
// piece (layers.ts), so nothing of it would ever cross one, and a piece under
// it would seem to float in front of it. So each piece draws over itself, a
// little, the boards that lie between it and the eye: their squares' tint and
// their hairlines, just where they cross it. How much of it a board takes is
// the look's own number (look.ts, `pieces`), apart from what a board takes of
// the squares behind it (`boards`): a piece reads through more than they do.

/**
 * Each further board takes less, so a piece deep in the tower still stands
 * out: all of them together cover a share `a` of it as `a * (1 - LET * a)`
 * (a board that covers half by itself: one 41%, two 55%, four 63%).
 */
const LET = 0.35;

const LEVELS = FRAME.levelY.length;
const colors = (list: Color[]) =>
  `vec3[${LEVELS}](${list.map((c) => `vec3(${[c.r, c.g, c.b].map((v) => v.toFixed(5)).join(', ')})`).join(', ')})`;

/**
 * GLSL: `vec3 veiled(vec3 col, vec3 at)`, the light `col` of a piece at `at`
 * (world space) seen through the boards before it.
 */
export const VEIL_GLSL = /* glsl */ `
  uniform float uVeil;
  uniform float uCover;
  uniform float uBright;
  uniform float uChecker;
  uniform float uLine;
  uniform int uVeils;
  uniform int uVeilFrom;
  uniform int uVeilStep;
  uniform vec3 uBoards[${LEVELS}];
  const vec3 BOARD_LIGHT[${LEVELS}] = ${colors(SQUARES.map((s) => s.light))};
  const vec3 BOARD_DARK[${LEVELS}] = ${colors(SQUARES.map((s) => s.dark))};
  const vec3 BOARD_LINE[${LEVELS}] = ${colors(LEVEL_COLORS.map((c) => new Color(c).convertLinearToSRGB()))};
  ${GRID_LINES}
  vec3 veiled(vec3 col, vec3 at) {
    // Where the line of sight crosses each board, and how that moves from one
    // pixel to the next: the same wherever along it the piece is
    vec3 ray = at - cameraPosition;
    vec3 rx = dFdx(at);
    vec3 ry = dFdy(at);
    float down = abs(ray.y) < 1e-4 ? 1e-4 : ray.y;
    vec4 dd = vec4(rx.xz - ray.xz * rx.y / down, ry.xz - ray.xz * ry.y / down);
    // Where a board hides less of a piece than of the squares behind it, it
    // shows less over the piece too: nothing of it where it hides nothing.
    // (By the root: in proportion, a black piece would sink into the squares.)
    float shows = sqrt(min(1.0, uVeil / max(uCover, 0.01)));
    vec4 veil = vec4(0.0);
    for (int i = 0; i < uVeils; i++) {
      int k = uVeilFrom + i * uVeilStep;
      float t = (${FRAME.levelY[0].toFixed(4)} + ${(FRAME.levelY[1] - FRAME.levelY[0]).toFixed(4)} * float(k) - cameraPosition.y) / down;
      vec2 cell = ((cameraPosition.xz + ray.xz * t) * vec2(1.0, -1.0) + ${FRAME.half.toFixed(4)}) / ${FRAME.pitch.toFixed(4)};
      vec2 past = abs(cell - ${(GRID_SIZE / 2).toFixed(1)});
      if (t > 0.0 && t < 1.0 && max(past.x, past.y) < ${(GRID_SIZE / 2 + MARGIN / FRAME.pitch).toFixed(4)}) {
        float focus = uBoards[k].x;
        float dim = uBoards[k].y;
        float built = uBoards[k].z;
        vec2 sq = floor(clamp(cell, 0.0, ${(GRID_SIZE - 0.001).toFixed(3)}));
        float light = mod(sq.x + sq.y + float(k), 2.0);
        vec3 board = (BOARD_DARK[k] * uBright + (BOARD_LIGHT[k] - BOARD_DARK[k]) * light * uChecker)
          * (1.0 + ${FOCUS_LIGHT.toFixed(2)} * focus);
        float there = (1.0 - ${OPEN.toFixed(2)} * dim) * built;
        veil = vec4(board * shows, uVeil) * there + veil * (1.0 - uVeil * there);
        vec2 nearest = floor(cell + 0.5);
        vec2 lines = gridLinesAt(cell, ${LINE_WIDTH.toFixed(4)}, dd * t / ${FRAME.pitch.toFixed(4)})
          * step(0.5, nearest) * step(nearest, vec2(${(GRID_SIZE - 0.5).toFixed(1)}));
        veil = mix(veil, vec4(BOARD_LINE[k], 1.0), max(lines.x, lines.y) * uLine * shows
          * (1.0 + 0.4 * focus) * (1.0 - ${STEP_BACK.toFixed(2)} * dim) * built);
      }
    }
    float some = 1.0 - ${LET.toFixed(2)} * veil.a;
    return col * (1.0 - veil.a * some) + veil.rgb;
  }`;

/** The line that lays the boards over a piece's light, in its shader's main. */
export const VEIL_CALL = 'gl_FragColor.rgb = veiled(gl_FragColor.rgb, vWorld);';

/** A piece's shader without the veil, for one no board ever stands before (the lobby's kings). */
export const unveiled = (fragmentShader: string) =>
  fragmentShader.replace(VEIL_GLSL, '').replace(VEIL_CALL, '');

/**
 * Each canvas's boards as the pieces see them, in threes: how far a board is
 * attended to, how far it steps back, and how much of it is there (none until
 * it is drawn: plates.tsx).
 */
const seen = new WeakMap<object, IUniform<number[]>>();
export const boardsSeen = (gl: WebGLRenderer | object) => {
  let boards = seen.get(gl);
  if (!boards) seen.set(gl, (boards = { value: Array.from({ length: 3 * LEVELS }, () => 0) }));
  return boards;
};

/** The uniforms of `veiled`, seen through no board until `setVeil`. */
export const veilUniforms = (): Record<string, IUniform> => ({
  uVeil: lookUniforms.uVeil,
  uCover: lookUniforms.uCover,
  uBright: lookUniforms.uBright,
  uChecker: lookUniforms.uChecker,
  uLine: lookUniforms.uLine,
  uVeils: { value: 0 },
  uVeilFrom: { value: 0 },
  uVeilStep: { value: 1 },
  uBoards: { value: Array.from({ length: 3 * LEVELS }, () => 0) },
});

/**
 * The boards that may lie between an eye at height `eye` and a piece standing
 * at `y`, from the one next to the piece: how many, the first, and the way to
 * the next. (The shader leaves out those its line of sight passes by.)
 */
export const boardsBefore = (y: number, eye: number) => {
  const up = eye > y;
  // (from below, the board the piece stands on is one of them)
  const between = FRAME.levelY
    .map((_, k) => k)
    .filter((k) => {
      const h = FRAME.levelY[k];
      return up ? h > y + 0.01 && h < eye : h < y + 0.01 && h > eye;
    });
  if (!up) between.reverse();
  return { count: between.length, from: between[0] ?? 0, step: up ? 1 : -1 };
};

/** Sets which boards a piece standing at height `y` is seen through. */
export const setVeil = (m: ShaderMaterial, gl: object, y: number, eye: number) => {
  const { count, from, step } = boardsBefore(y, eye);
  const u = m.uniforms;
  u.uBoards = boardsSeen(gl);
  u.uVeils.value = count;
  u.uVeilFrom.value = from;
  u.uVeilStep.value = step;
};
