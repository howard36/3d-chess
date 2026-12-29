import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameOver } from '../game/history';
import { MATE_HOLD_MS } from '../lib/mate';
import { toppled } from '../three/toppled';
import { useEndCard } from './useEndCard';

// The clock and the frames are run by hand, apart: a tab out of sight draws no
// frames while its clock goes on. (GameScreen.endModal.test.tsx has the card in
// the page, its frames coming steadily.)
let now = 0;
let nextId = 0;
const frames = new Map<number, FrameRequestCallback>();

/** `ms` in sight, a frame every 16 ms. */
const play = (ms: number) =>
  act(() => {
    for (const end = now + ms; now < end;) {
      now += 16;
      const due = [...frames.values()];
      frames.clear();
      due.forEach((frame) => frame(now));
    }
  });
/** `ms` out of sight: no frame comes. */
const hide = (ms: number) => {
  now += ms;
};

beforeEach(() => {
  now = 1000;
  frames.clear();
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) => {
    frames.set(++nextId, frame);
    return nextId;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const mate: GameOver = { result: 'checkmate', winner: 'black' };
const draw: GameOver = { result: 'stalemate' };
/** The card of a game that has just ended while the page was open. */
const cardOf = (gameOver: GameOver) => {
  const { result } = renderHook(() => useEndCard(gameOver, true));
  return () => result.current;
};

describe('the result card of a game that ends while the tab is out of sight', () => {
  it('waits for the king to fall, once the player is back', () => {
    const shown = cardOf(mate);
    hide(60_000);
    play(2000);
    expect(shown()).toBe(false);
    toppled();
    play(MATE_HOLD_MS - 50);
    expect(shown()).toBe(false);
    play(100);
    expect(shown()).toBe(true);
  });

  it('keeps its hold on the final board for a player who leaves during it', () => {
    const shown = cardOf(mate);
    play(2000);
    toppled();
    play(300);
    hide(60_000);
    play(MATE_HOLD_MS - 500);
    expect(shown()).toBe(false);
    play(250);
    expect(shown()).toBe(true);
  });

  it('still comes if the king never falls', () => {
    const shown = cardOf(mate);
    hide(60_000);
    play(12_000);
    expect(shown()).toBe(true);
  });

  it('follows the last move of a draw, which glides (460 ms) once the player is back', () => {
    const shown = cardOf(draw);
    hide(60_000);
    play(460);
    expect(shown()).toBe(false);
    play(150);
    expect(shown()).toBe(true);
  });
});
