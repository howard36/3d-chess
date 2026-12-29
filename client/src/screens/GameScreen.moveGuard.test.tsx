import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WebSocketMessage } from '../types/messages';
import type { Move } from '../engine';
import type { GameSocket } from '../hooks/useGameSocket';
import type { GameCanvasProps } from './GameCanvas';
import { fakeSocket, gameScreenAt } from './testSupport';
import { setStoredRole } from '../lib/playerRole';

// No WebGL in jsdom: the board's canvas is stubbed, and only hands over its
// onMove.
const board = vi.hoisted(() => ({ onMove: null as ((move: Move) => void) | null }));
vi.mock('./GameCanvas', () => ({
  default: (props: GameCanvasProps) => {
    board.onMove = props.onMove;
    return null;
  },
}));

const move: Move = { from: { x: 0, y: 1, z: 1 }, to: { x: 0, y: 1, z: 2 } };

/** The 3D board comes in its own chunk (GameCanvas): wait until it has mounted. */
const boardMounted = () =>
  vi.waitFor(() => {
    if (!board.onMove) throw new Error('the board has not mounted yet');
  });

beforeEach(() => {
  localStorage.clear();
  // White's player: the seat was stored when the game was created
  setStoredRole('ABC123', 'white');
  board.onMove = null;
});

describe('sending a move', () => {
  it('sends it once, however many times the board asks before the page redraws', async () => {
    const send = vi.fn(() => true);
    render(gameScreenAt(fakeSocket([{ type: 'game_start', color: 'white' }], send)));
    await boardMounted();
    act(() => {
      board.onMove!(move);
      board.onMove!(move);
    });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('sends the next move once the first has come back', async () => {
    const send = vi.fn(() => true);
    const start: WebSocketMessage[] = [{ type: 'game_start', color: 'white' }];
    const { rerender } = render(gameScreenAt(fakeSocket(start, send)));
    await boardMounted();
    act(() => board.onMove!(move));
    // Still waiting: nothing more is sent
    act(() => board.onMove!(move));
    expect(send).toHaveBeenCalledTimes(1);
    // The echo, and Black's reply
    const later: WebSocketMessage[] = [
      ...start,
      { type: 'move_made', by: 'white', from: 'Ba2', to: 'Ca2' },
      { type: 'move_made', by: 'black', from: 'De5', to: 'Ce5' },
    ];
    rerender(gameScreenAt(fakeSocket(later, send)));
    act(() => board.onMove!({ from: { x: 1, y: 1, z: 1 }, to: { x: 1, y: 1, z: 2 } }));
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('lets the player try again after a refusal', async () => {
    const send = vi.fn(() => true);
    const start: WebSocketMessage[] = [{ type: 'game_start', color: 'white' }];
    const { rerender } = render(gameScreenAt(fakeSocket(start, send)));
    await boardMounted();
    act(() => board.onMove!(move));
    rerender(
      gameScreenAt(
        fakeSocket(
          [...start, { type: 'error', code: 'wrong_turn', message: 'Not your turn' }],
          send,
        ),
      ),
    );
    act(() => board.onMove!(move));
    expect(send).toHaveBeenCalledTimes(2);
  });
});

/**
 * A take-back can be granted, and the opponent play on from it, before this
 * page hears of it: a move made meanwhile on the board still shown would be
 * recorded on the other, where it may not even be playable.
 */
describe('a take-back on its way', () => {
  // White has moved and Black has replied: White's turn
  const replied: WebSocketMessage[] = [
    {
      type: 'game_state',
      color: 'white',
      started: true,
      moves: [
        { by: 'white', from: 'Bc2', to: 'Cc2' },
        { by: 'black', from: 'Dc4', to: 'Cc4' },
      ],
    },
  ];
  const theirRequest: WebSocketMessage = { type: 'takeback_requested', by: 'black', ply: 2 };
  const myRequest: WebSocketMessage = { type: 'takeback_requested', by: 'white', ply: 2 };
  const refusal: WebSocketMessage = { type: 'error', code: 'invalid_takeback', message: 'No' };
  const takenBack: WebSocketMessage = {
    type: 'game_state',
    color: 'white',
    started: true,
    moves: [],
  };

  /** White's page over `log`; `hear` adds messages to it, `moves` says whether a move goes. */
  const page = async (log: WebSocketMessage[]) => {
    const send = vi.fn<GameSocket['send']>(() => true);
    const { rerender } = render(gameScreenAt(fakeSocket(log, send)));
    await boardMounted();
    const sentMoves = () => send.mock.calls.filter(([m]) => m.type === 'move').length;
    return {
      hear: (messages: WebSocketMessage[], overrides: Partial<GameSocket> = {}) => {
        log = [...log, ...messages];
        rerender(gameScreenAt(fakeSocket(log, send, overrides)));
      },
      moves: () => {
        const before = sentMoves();
        act(() => board.onMove!(move));
        return sentMoves() > before;
      },
    };
  };
  const ask = () => fireEvent.click(screen.getByTestId('take-back'));
  const grant = () => fireEvent.click(screen.getByRole('button', { name: 'Accept' }));

  it.each([
    ['asked for, until it stands', replied, ask, [myRequest]],
    ['asked for, until it is refused', replied, ask, [refusal]],
    ['asked for, until it is granted', replied, ask, [takenBack]],
    ['granted, until the board is taken back', [...replied, theirRequest], grant, [takenBack]],
    ['granted, until that is refused', [...replied, theirRequest], grant, [refusal]],
  ])('holds the board: %s', async (_, log, click, answer) => {
    const { hear, moves } = await page(log);
    click();
    expect(moves()).toBe(false);
    hear([{ type: 'presence', color: 'black', online: true }]);
    expect(moves()).toBe(false);
    hear(answer);
    expect(moves()).toBe(true);
  });

  it('is not answered by the opponent’s move, nor by a request of theirs', async () => {
    const { hear, moves } = await page([{ ...replied[0], moves: [] } as WebSocketMessage]);
    hear([{ type: 'move_made', by: 'white', from: 'Bc2', to: 'Cc2' }]);
    ask();
    hear([{ type: 'move_made', by: 'black', from: 'Dc4', to: 'Cc4' }, theirRequest]);
    expect(moves()).toBe(false);
    hear([refusal]);
    expect(moves()).toBe(true);
  });

  it('is let go of when the connection drops before the answer', async () => {
    const { hear, moves } = await page(replied);
    ask();
    hear([], { status: 'reconnecting' });
    expect(moves()).toBe(false);
    const session = { sessionId: 2, sessionStartIndex: replied.length };
    hear([], session);
    expect(moves()).toBe(false);
    hear(replied, session);
    expect(moves()).toBe(true);
  });

  it('keeps a typed move in the box, to play once the answer is in', async () => {
    const { hear } = await page(replied);
    const box = screen.getByRole('textbox', { name: /Type a move/ });
    const enter = () => fireEvent.submit(screen.getByRole('form', { name: 'Type a move' }));
    ask();
    fireEvent.change(box, { target: { value: 'Cc2-Dc2' } });
    enter();
    expect(box).toHaveValue('Cc2-Dc2');
    hear([myRequest]);
    enter();
    expect(box).toHaveValue('');
  });
});
