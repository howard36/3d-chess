import { describe, expect, it } from 'vitest';
import { PieceType } from '../../engine/pieces';
import { lookUniforms } from './look';
import { FRAME } from './palette';
import { bodyMaterial } from './pieces';
import { boardsBefore, boardsSeen, setVeil, unveiled } from './veil';

// The boards between a piece and the eye cover it a little, so it shows that
// it stands beneath them (veil.ts).

/** The boards a piece on `level` is seen through, from the one next to it. */
const before = (level: number, eye: number) => {
  const { count, from, step } = boardsBefore(FRAME.levelY[level], eye);
  return Array.from({ length: count }, (_, i) => from + i * step);
};

describe('the boards before a piece', () => {
  it('are every board over it, from the one next to it, seen from above', () => {
    expect(before(0, 30)).toEqual([1, 2, 3, 4]);
    expect(before(3, 30)).toEqual([4]);
    expect(before(4, 30)).toEqual([]);
  });

  it('are only those below the eye when it is among the levels', () => {
    const eye = (FRAME.levelY[2] + FRAME.levelY[3]) / 2;
    expect(before(0, eye)).toEqual([1, 2]);
    expect(before(2, eye)).toEqual([]);
    // (a piece higher than the eye is seen through its own board first)
    expect(before(4, eye)).toEqual([4, 3]);
  });

  it('are its own and those below it, seen from below', () => {
    expect(before(2, -30)).toEqual([2, 1, 0]);
    expect(before(0, -30)).toEqual([0]);
  });

  it('are given to its material, with how its canvas shows each', () => {
    const canvas = {};
    const m = bodyMaterial('black', PieceType.Pawn, 1, 'steady');
    expect(m.uniforms.uVeils.value).toBe(0);
    setVeil(m, canvas, FRAME.levelY[1], 30);
    expect(m.uniforms.uVeils.value).toBe(3);
    expect(m.uniforms.uVeilFrom.value).toBe(2);
    expect(m.uniforms.uVeilStep.value).toBe(1);
    // Shared, so a board that opens up opens for every piece; none is there
    // until the boards are drawn
    expect(m.uniforms.uBoards).toBe(boardsSeen(canvas));
    expect(boardsSeen(canvas).value).toEqual(Array.from({ length: 15 }, () => 0));
    expect(boardsSeen({})).not.toBe(boardsSeen(canvas));
  });

  it('cover it by the look’s one measure, shared with every piece', () => {
    const m = bodyMaterial('white', PieceType.Rook, 0, 'steady');
    expect(m.uniforms.uVeil).toBe(lookUniforms.uVeil);
    // In the boards' own shades, whatever the look makes of them
    expect(m.uniforms.uBright).toBe(lookUniforms.uBright);
    expect(m.uniforms.uChecker).toBe(lookUniforms.uChecker);
    expect(m.uniforms.uLine).toBe(lookUniforms.uLine);
  });

  it('are left out whole of a piece no board stands before (the lobby’s kings)', () => {
    const shader = bodyMaterial('white', PieceType.King, 0).fragmentShader;
    expect(shader).toContain('veiled(gl_FragColor.rgb, vWorld)');
    expect(unveiled(shader)).not.toMatch(/veiled\(|uVeil|uBoards|gridLines/);
  });
});
