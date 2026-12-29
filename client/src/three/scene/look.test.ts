// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import source from './look.ts?raw';

const STORED = '3dchess:look';
/** The module as a page loads it. */
const load = async () => {
  vi.resetModules();
  return import('./look');
};

describe('the look', () => {
  beforeEach(() => localStorage.clear());

  it('is the game’s own until it is changed, and gives the shaders what a board hides', async () => {
    const { getLook, LOOK, LOOK_RANGE, lookUniforms } = await load();
    expect(getLook()).toEqual(LOOK);
    expect(lookUniforms.uCover.value).toBeCloseTo(1 - LOOK.boards);
    expect(lookUniforms.uVeil.value).toBeCloseTo(1 - LOOK.pieces);
    expect(lookUniforms.uBright.value).toBe(LOOK.brightness);
    for (const [k, [least, most]] of Object.entries(LOOK_RANGE)) {
      expect(LOOK[k as keyof typeof LOOK]).toBeGreaterThanOrEqual(least);
      expect(LOOK[k as keyof typeof LOOK]).toBeLessThanOrEqual(most);
    }
  });

  it('changes for every board at once, and is kept for the next visit', async () => {
    const first = await load();
    const heard = vi.fn();
    const stop = first.onLook(heard);
    const cover = first.lookUniforms.uCover;
    first.setLook({ boards: 0.7 });
    expect(first.lookUniforms.uCover).toBe(cover);
    expect(cover.value).toBeCloseTo(0.3);
    expect(first.getLook()).toEqual({ ...first.LOOK, boards: 0.7 });
    expect(heard).toHaveBeenCalledTimes(1);
    stop();
    first.setLook({ lines: 1 });
    expect(heard).toHaveBeenCalledTimes(1);

    const next = await load();
    expect(next.getLook()).toEqual({ ...next.LOOK, boards: 0.7, lines: 1 });
    expect(next.lookUniforms.uCover.value).toBeCloseTo(0.3);
  });

  it('leaves nothing behind once it is the game’s own again', async () => {
    const { LOOK, setLook } = await load();
    setLook({ brightness: 0.3 });
    expect(localStorage.getItem(STORED)).not.toBeNull();
    setLook(LOOK);
    expect(localStorage.getItem(STORED)).toBeNull();
  });

  it('drops a number the look no longer has, and keeps the rest', async () => {
    // (the light on a piece's square, once a slider)
    localStorage.setItem(STORED, JSON.stringify({ boards: 0.6, squares: 0.3 }));
    const { getLook, LOOK } = await load();
    expect(getLook()).toEqual({ ...LOOK, boards: 0.6 });
  });

  it('keeps each number in its range, and reads nothing it cannot use', async () => {
    localStorage.setItem(STORED, JSON.stringify({ boards: 7, pieces: 'x', lines: null, more: 1 }));
    const { getLook, LOOK, LOOK_RANGE } = await load();
    expect(getLook()).toEqual({ ...LOOK, boards: LOOK_RANGE.boards[1] });
    for (const broken of ['{', 'null', '3']) {
      localStorage.setItem(STORED, broken);
      const again = await load();
      expect(again.getLook()).toEqual(again.LOOK);
    }
  });

  it('imports nothing: the tutorial’s card reads it before three.js has loaded', () => {
    expect(source).toContain('export const setLook');
    expect(source).not.toMatch(/^\s*import\b|\bimport\(|\bfrom\s+'/m);
  });

  it('still changes where nothing can be kept', async () => {
    const refuse = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    const { getLook, setLook } = await load();
    setLook({ checker: 0.4 });
    expect(getLook().checker).toBe(0.4);
    refuse.mockRestore();
  });
});
