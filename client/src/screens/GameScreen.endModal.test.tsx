import { MATE_HOLD_MS } from '../lib/mate';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameState, MoveRecord, WebSocketMessage } from '../types/messages';
import { Board } from '../engine';
import { fromZXY } from '../engine/coords';
import { fakeSocket, gameScreenAt } from './testSupport';
import { SHORT_GAME } from '../game/shortGame';

// No WebGL in jsdom: the board's canvas (GameView's lazy GameCanvas) is stubbed.
vi.mock('./GameCanvas', () => ({ default: () => <div data-testid="r3f-canvas" /> }));
// The mated king's topple, which the card follows: fired by hand here
const topple = vi.hoisted(() => ({ listeners: new Set<() => void>() }));
vi.mock('../three/toppled', () => ({
  onToppled: (listener: () => void) => {
    topple.listeners.add(listener);
    return () => topple.listeners.delete(listener);
  },
}));
const kingFell = () => topple.listeners.forEach((listener) => listener());

// The showcase game: 17 plies ending in White's mate.
const records = SHORT_GAME.map((m, i) => {
  const [from, to] = m.split('-');
  return { by: i % 2 === 0 ? ('white' as const) : ('black' as const), from, to };
});

const screenFor = (messages: WebSocketMessage[]) => gameScreenAt(fakeSocket(messages));

const beforeMate: WebSocketMessage[] = [
  { type: 'game_start', color: 'white' },
  ...records.slice(0, -1).map((r) => ({ type: 'move_made' as const, ...r })),
];
const mated: WebSocketMessage[] = [
  ...beforeMate,
  { type: 'move_made', ...records[records.length - 1] },
];

const result = () => screen.queryByRole('dialog', { name: 'You win' });

/** A page with the game at `moves` loses its connection; the rejoin is answered with `rejoined`. */
const drop = (moves: MoveRecord[], rejoined: Partial<GameState>) => {
  const state = (over: Partial<GameState>): WebSocketMessage => ({
    type: 'game_state',
    color: 'white',
    started: true,
    moves,
    ...over,
  });
  const log = [state({})];
  const { rerender } = render(screenFor(log));
  rerender(gameScreenAt(fakeSocket(log, undefined, { status: 'reconnecting' })));
  const session = { sessionId: 2, sessionStartIndex: log.length };
  rerender(gameScreenAt(fakeSocket([...log, state(rejoined)], undefined, session)));
};

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
});
afterEach(() => vi.useRealTimers());

describe('the result card after a mate', () => {
  it('turns the turn pill into the result, said to the player', () => {
    const { rerender } = render(screenFor(beforeMate));
    expect(screen.getByTestId('turn-indicator')).toHaveAttribute('data-turn', 'white');
    rerender(screenFor(mated));
    const pill = screen.getByTestId('turn-indicator');
    expect(pill).toHaveTextContent('Checkmate · you win');
    expect(pill).toHaveAttribute('data-result', 'checkmate');
    expect(pill).toHaveAttribute('data-winner', 'white');
  });

  it('tells the loser plainly, with the winner by colour for screen readers', () => {
    render(screenFor([{ type: 'game_state', color: 'black', started: true, moves: records }]));
    expect(screen.getByRole('dialog', { name: 'You lose' })).toHaveAccessibleDescription(
      'by checkmate',
    );
    expect(screen.getByTestId('turn-indicator')).toHaveTextContent('Checkmate · you lose');
    expect(screen.getByRole('button', { name: 'Rematch' })).toHaveFocus();
  });

  it('waits for the mated king to strike the floor, not for the pulse', () => {
    const { rerender } = render(screenFor(beforeMate));
    rerender(screenFor(mated));
    expect(result()).not.toBeInTheDocument();
    // However long the board takes to topple the king (a slow device)...
    act(() => vi.advanceTimersByTime(8000));
    expect(result()).not.toBeInTheDocument();
    // ...the card follows its signal, after a hold on the final board
    act(() => kingFell());
    act(() => vi.advanceTimersByTime(MATE_HOLD_MS - 50));
    expect(result()).not.toBeInTheDocument();
    act(() => vi.advanceTimersByTime(100));
    expect(result()).toBeInTheDocument();
  });

  it('shows the card anyway if the board never says (its frames stopped)', () => {
    const { rerender } = render(screenFor(beforeMate));
    rerender(screenFor(mated));
    act(() => vi.advanceTimersByTime(11900));
    expect(result()).not.toBeInTheDocument();
    act(() => vi.advanceTimersByTime(200));
    expect(result()).toBeInTheDocument();
  });

  it('can be put away to study the final board, leaving the rematch below it', () => {
    render(screenFor([{ type: 'game_state', color: 'white', started: true, moves: records }]));
    expect(result()).toBeInTheDocument();
    expect(document.querySelector('[data-intro]')).toHaveAttribute('inert');
    act(() => screen.getByRole('button', { name: 'Close' }).click());
    expect(result()).not.toBeInTheDocument();
    expect(document.querySelector('[data-intro]')).not.toHaveAttribute('inert');
    expect(screen.getByRole('button', { name: 'Rematch' })).toBeInTheDocument();
  });

  it('stays put away when the connection drops and comes back', () => {
    // Every rejoin is answered with the whole game again, in a new message
    const rejoined = (): WebSocketMessage => ({
      type: 'game_state',
      color: 'white',
      started: true,
      moves: records.map((r) => ({ ...r })),
    });
    const log = [rejoined()];
    const { rerender } = render(screenFor(log));
    act(() => screen.getByRole('button', { name: 'Close' }).click());
    rerender(gameScreenAt(fakeSocket(log, undefined, { status: 'reconnecting' })));
    const session = { sessionId: 2, sessionStartIndex: log.length };
    rerender(gameScreenAt(fakeSocket([...log, rejoined()], undefined, session)));
    expect(result()).not.toBeInTheDocument();
    expect(document.querySelector('[data-intro]')).not.toHaveAttribute('inert');
  });

  it('closes with Escape too', () => {
    render(screenFor([{ type: 'game_state', color: 'white', started: true, moves: records }]));
    act(() => {
      fireEvent.keyDown(screen.getByRole('button', { name: 'Rematch' }), { key: 'Escape' });
    });
    expect(result()).not.toBeInTheDocument();
  });

  it('closes with Escape after a click on the card itself, off its buttons', async () => {
    render(screenFor([{ type: 'game_state', color: 'white', started: true, moves: records }]));
    // A click on its words would leave the focus on the page, out of Escape's reach
    await userEvent.click(within(result()!).getByRole('heading'));
    await userEvent.keyboard('{Escape}');
    expect(result()).not.toBeInTheDocument();
  });

  it('shows at once when a finished game is reopened', () => {
    // The page draws before the server has answered its rejoin
    localStorage.setItem('3dchess:role:ABC123', 'white');
    const { rerender } = render(screenFor([]));
    rerender(
      screenFor([{ type: 'game_state', color: 'white', started: true, moves: [...records] }]),
    );
    expect(result()).toBeInTheDocument();
  });

  it.each([1, 2])(
    'waits for the king to fall when the mate comes in a reconnect, last of %i new moves',
    (missed) => {
      drop(records.slice(0, -missed), { moves: records });
      expect(result()).not.toBeInTheDocument();
      act(() => kingFell());
      act(() => vi.advanceTimersByTime(MATE_HOLD_MS - 50));
      expect(result()).not.toBeInTheDocument();
      act(() => vi.advanceTimersByTime(100));
      expect(result()).toBeInTheDocument();
    },
  );

  it('stays up when the connection drops and comes back after the end', () => {
    drop(records, {});
    expect(result()).toBeInTheDocument();
  });
});

describe('the result card after a stalemate', () => {
  it('follows the last move shortly, once it has landed', () => {
    // A stalemate stood in for: the engine calls White stalemated once Black's
    // unicorn stands on Ba1 (the game's second move)
    const stalemate = vi.spyOn(Board.prototype, 'isStalemate').mockImplementation(function (
      this: Board,
      side,
    ) {
      return side === 'white' && this.getPiece(fromZXY('Ba1'))?.color === 'black';
    });
    const before: WebSocketMessage[] = [
      { type: 'game_start', color: 'white' },
      { type: 'move_made', ...records[0] },
    ];
    const { rerender } = render(screenFor(before));
    rerender(screenFor([...before, { type: 'move_made', ...records[1] }]));
    expect(screen.getByTestId('turn-indicator')).toHaveTextContent('Stalemate · draw');
    const draw = () => screen.queryByRole('dialog', { name: 'Draw' });
    // The move's glide (460 ms) lands first...
    act(() => vi.advanceTimersByTime(500));
    expect(draw()).not.toBeInTheDocument();
    // ...and the card follows at 0.6 s
    act(() => vi.advanceTimersByTime(150));
    expect(draw()).toHaveAccessibleDescription('by stalemate');
    stalemate.mockRestore();
  });
});

describe('the result card after the players end the game while the connection is down', () => {
  it.each([
    ['You win', { result: 'resignation', winner: 'white' }],
    ['Draw', { result: 'agreement' }],
  ] as const)('follows a moment after the reconnect: %s', (name, ending) => {
    drop(records.slice(0, -1), { ending });
    const card = () => screen.queryByRole('dialog', { name });
    expect(card()).not.toBeInTheDocument();
    act(() => vi.advanceTimersByTime(650));
    expect(card()).toBeInTheDocument();
  });
});

describe('the result card after a repetition', () => {
  it('says the game is drawn, and how', () => {
    // The knights out and back twice: the start stands for the third time
    const shuffle = ['Ab1-Cc1', 'Ed5-Cc5', 'Cc1-Ab1', 'Cc5-Ed5'];
    const moves = [...shuffle, ...shuffle].map((m, i) => {
      const [from, to] = m.split('-');
      return { by: i % 2 ? ('black' as const) : ('white' as const), from, to };
    });
    render(screenFor([{ type: 'game_state', color: 'white', started: true, moves }]));
    expect(screen.getByTestId('turn-indicator')).toHaveAttribute('data-result', 'repetition');
    expect(screen.getByRole('dialog', { name: 'Draw' })).toHaveAccessibleDescription(
      'by repetition',
    );
  });
});
