import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WebSocketMessage } from '../types/messages';
import { fakeSocket, gameScreenAt } from './testSupport';
import { YOUR_MOVE_TITLE } from '../hooks/useTabSignal';

// No WebGL in jsdom: the board's canvas (GameView's lazy GameCanvas) is stubbed.
vi.mock('./GameCanvas', () => ({ default: () => <div data-testid="r3f-canvas" /> }));

const started = (color: 'white' | 'black' = 'white'): WebSocketMessage[] => [
  { type: 'game_state', color, started: true, moves: [{ by: 'white', from: 'Bc2', to: 'Cc2' }] },
];

/** The game page over a log, with what it sends recorded. */
const play = (messages: WebSocketMessage[]) => {
  const sent: WebSocketMessage[] = [];
  const socket = (log: WebSocketMessage[]) =>
    fakeSocket(log, (m) => {
      // (not the page's own asks for its seat)
      if (!['look_game', 'rejoin_game'].includes(m.type)) sent.push(m);
      return true;
    });
  const view = render(gameScreenAt(socket(messages)));
  return { sent, rerender: (log: WebSocketMessage[]) => view.rerender(gameScreenAt(socket(log))) };
};

const flag = () => screen.getByRole('button', { name: 'Resign or offer a draw' });

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
});
afterEach(() => vi.useRealTimers());

describe('resigning', () => {
  it('asks once more, and a doubled click or Cancel resigns nothing', () => {
    const { sent } = play(started());
    act(() => flag().click());
    expect(flag()).toHaveAttribute('aria-expanded', 'true');
    act(() => screen.getByRole('button', { name: 'Resign' }).click());
    expect(screen.getByText('Resign?')).toBeInTheDocument();
    // The safe answer has the focus
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
    // A click hard on the heels of the first is the same click, doubled
    act(() => screen.getByRole('button', { name: 'Resign' }).click());
    expect(sent).toEqual([]);
    act(() => screen.getByRole('button', { name: 'Cancel' }).click());
    expect(screen.queryByText('Resign?')).not.toBeInTheDocument();
    expect(flag()).toHaveAttribute('aria-expanded', 'false');
    expect(flag()).toHaveFocus();
    expect(sent).toEqual([]);
  });

  it('sends the resignation once confirmed', () => {
    const { sent } = play(started());
    act(() => flag().click());
    act(() => screen.getByRole('button', { name: 'Resign' }).click());
    act(() => vi.advanceTimersByTime(500));
    act(() => screen.getByRole('button', { name: 'Resign' }).click());
    expect(sent).toEqual([{ type: 'resign' }]);
    expect(screen.queryByRole('group', { name: 'Game' })).not.toBeInTheDocument();
  });

  it('puts the menu away on Escape', () => {
    play(started());
    act(() => flag().click());
    act(() => {
      fireEvent.keyDown(screen.getByRole('button', { name: 'Offer draw' }), { key: 'Escape' });
    });
    expect(screen.queryByRole('group', { name: 'Game' })).not.toBeInTheDocument();
  });

  it('shows the result to both sides, and the controls go', () => {
    const ended: WebSocketMessage = { type: 'game_ended', result: 'resignation', winner: 'white' };
    const { rerender } = play(started());
    rerender([...started(), ended]);
    const pill = screen.getByTestId('turn-indicator');
    expect(pill).toHaveTextContent('Black resigned · you win');
    expect(pill).toHaveAttribute('data-result', 'resignation');
    expect(pill).toHaveAttribute('data-winner', 'white');
    expect(screen.queryByTestId('game-actions')).not.toBeInTheDocument();
    expect(screen.getByTestId('move-announcer')).toHaveTextContent('Black resigned. You win.');
    // The card follows a moment later
    act(() => vi.advanceTimersByTime(700));
    expect(screen.getByRole('dialog', { name: 'You win' })).toHaveAccessibleDescription(
      'Black resigned',
    );
  });

  it('takes "Your move" off the tab once the opponent resigns', () => {
    // Black's move: the tab says so, until White resigns, and then the page's own again
    const title = document.title;
    const { rerender } = play(started('black'));
    expect(document.title).toBe(YOUR_MOVE_TITLE);
    rerender([...started('black'), { type: 'game_ended', result: 'resignation', winner: 'black' }]);
    expect(document.title).toBe(title);
  });

  it('tells the side that resigned, and comes back that way on a rejoin', () => {
    play([
      {
        ...started('black')[0],
        ending: { result: 'resignation', winner: 'white' },
      } as WebSocketMessage,
    ]);
    expect(screen.getByTestId('turn-indicator')).toHaveTextContent('Black resigned · you lose');
    expect(screen.getByRole('dialog', { name: 'You lose' })).toBeInTheDocument();
  });
});

describe('draw offers', () => {
  it('offers a draw, then waits on it', () => {
    const { sent, rerender } = play(started());
    act(() => flag().click());
    act(() => screen.getByRole('button', { name: 'Offer draw' }).click());
    expect(sent).toEqual([{ type: 'offer_draw' }]);
    rerender([...started(), { type: 'draw_offered', by: 'white', ply: 1 }]);
    expect(screen.getByTestId('draw-pending')).toHaveTextContent('Draw offered');
    expect(screen.getByTestId('draw-announcer')).toHaveTextContent('Draw offered.');
    act(() => flag().click());
    expect(screen.getByRole('button', { name: 'Draw offered' })).toBeDisabled();
    // Declined: said, and no other offer until a move
    rerender([
      ...started(),
      { type: 'draw_offered', by: 'white', ply: 1 },
      { type: 'draw_declined', by: 'black', ply: 1 },
    ]);
    expect(screen.queryByTestId('draw-pending')).not.toBeInTheDocument();
    expect(screen.getByTestId('draw-declined')).toHaveTextContent('Draw declined');
    expect(screen.getByRole('button', { name: 'Offer draw' })).toBeDisabled();
  });

  it('puts the opponent’s offer to the player, to accept or decline', () => {
    const offered: WebSocketMessage[] = [
      ...started('black'),
      { type: 'draw_offered', by: 'white', ply: 1 },
    ];
    const { sent, rerender } = play(offered);
    const prompt = screen.getByTestId('draw-offer');
    expect(prompt).toHaveTextContent('Draw offered');
    expect(screen.getByTestId('draw-announcer')).toHaveTextContent('Your opponent offers a draw.');
    // Nothing takes the focus on its own
    expect(document.body).toHaveFocus();
    act(() => within(prompt).getByRole('button', { name: 'Decline' }).click());
    act(() => within(prompt).getByRole('button', { name: 'Accept' }).click());
    expect(sent).toEqual([{ type: 'decline_draw' }, { type: 'accept_draw' }]);
    // A move cancels it
    rerender([...offered, { type: 'move_made', by: 'black', from: 'Dc4', to: 'Cc4' }]);
    expect(screen.queryByTestId('draw-offer')).not.toBeInTheDocument();
  });

  it('ends the game drawn by agreement', () => {
    play([
      ...started(),
      { type: 'draw_offered', by: 'white', ply: 1 },
      { type: 'game_ended', result: 'agreement' },
    ]);
    const pill = screen.getByTestId('turn-indicator');
    expect(pill).toHaveTextContent('Draw agreed');
    expect(pill).toHaveAttribute('data-result', 'agreement');
    expect(pill).not.toHaveAttribute('data-winner');
    act(() => vi.advanceTimersByTime(700));
    expect(screen.getByRole('dialog', { name: 'Draw' })).toHaveAccessibleDescription(
      'by agreement',
    );
  });

  it('takes nothing while the connection is down', () => {
    render(gameScreenAt(fakeSocket(started(), () => true, { status: 'reconnecting' })));
    expect(flag()).toBeDisabled();
  });
});

describe('take-backs', () => {
  const takeBack = () => screen.getByTestId('take-back');
  /** White has moved, and Black has replied: the record two moves long. */
  const replied = (color: 'white' | 'black'): WebSocketMessage[] => [
    ...started(color),
    { type: 'move_made', by: 'black', from: 'Dc4', to: 'Cc4' },
  ];

  it('asks the opponent, then waits on the answer', () => {
    const { sent, rerender } = play(replied('white'));
    expect(takeBack()).toHaveAccessibleName('Ask to take back move');
    act(() => takeBack().click());
    expect(sent).toEqual([{ type: 'request_takeback' }]);
    const asked: WebSocketMessage[] = [
      ...replied('white'),
      { type: 'takeback_requested', by: 'white', ply: 2 },
    ];
    rerender(asked);
    expect(screen.getByTestId('takeback-pending')).toHaveTextContent('Take-back requested');
    expect(screen.getByTestId('takeback-announcer')).toHaveTextContent('Take-back requested.');
    // Once a move
    expect(takeBack()).toBeDisabled();
    rerender([...asked, { type: 'takeback_declined', by: 'black', ply: 2 }]);
    expect(screen.queryByTestId('takeback-pending')).not.toBeInTheDocument();
    expect(screen.getByTestId('takeback-declined')).toHaveTextContent('Take-back declined');
    expect(takeBack()).toBeDisabled();
  });

  it('asks once until the server answers, however often it is tapped', () => {
    // A phone's double tap: the second ask would be refused, its error left standing
    const { sent, rerender } = play(replied('white'));
    act(() => takeBack().click());
    act(() => takeBack().click());
    expect(sent).toEqual([{ type: 'request_takeback' }]);
    // Refused for another reason: asked again, it goes
    rerender([...replied('white'), { type: 'error', code: 'invalid_takeback', message: 'No' }]);
    act(() => takeBack().click());
    expect(sent).toEqual([{ type: 'request_takeback' }, { type: 'request_takeback' }]);
  });

  it('names the ply of a move played while the request stands, and of no other', () => {
    // Granted while the move is on its way, it would be recorded on the board
    // taken back to: the ply has the server refuse it. A server from before
    // the field refuses any move that carries it, so no other move does
    const asked: WebSocketMessage = { type: 'takeback_requested', by: 'white', ply: 2 };
    const playedOver = (log: WebSocketMessage[]) => {
      const { sent } = play(log);
      fireEvent.change(screen.getByRole('textbox', { name: /Type a move/ }), {
        target: { value: 'Cc2-Dc2' },
      });
      fireEvent.submit(screen.getByRole('form', { name: 'Type a move' }));
      cleanup();
      return sent;
    };
    const move = { type: 'move', from: 'Cc2', to: 'Dc2' };
    expect(playedOver([...replied('white'), asked])).toEqual([{ ...move, ply: 2 }]);
    expect(playedOver(replied('white'))).toEqual([move]);
    const declined: WebSocketMessage = { type: 'takeback_declined', by: 'black', ply: 2 };
    expect(playedOver([...replied('white'), asked, declined])).toEqual([move]);
  });

  it('puts the opponent’s request to the player, to accept or decline', () => {
    const asked: WebSocketMessage[] = [
      ...replied('black'),
      { type: 'takeback_requested', by: 'white', ply: 2 },
    ];
    const { sent, rerender } = play(asked);
    const prompt = screen.getByTestId('takeback-offer');
    expect(prompt).toHaveTextContent('Take-back requested');
    expect(screen.getByTestId('takeback-announcer')).toHaveTextContent(
      'Your opponent asks to take back a move.',
    );
    expect(document.body).toHaveFocus();
    act(() => within(prompt).getByRole('button', { name: 'Decline' }).click());
    act(() => within(prompt).getByRole('button', { name: 'Accept' }).click());
    expect(sent).toEqual([{ type: 'decline_takeback' }, { type: 'accept_takeback' }]);
    // Granted: the server sends the game as it now stands
    rerender([...asked, { type: 'game_state', color: 'black', started: true, moves: [] }]);
    expect(screen.queryByTestId('takeback-offer')).not.toBeInTheDocument();
    const announcer = screen.getByTestId('move-announcer');
    expect(announcer).toHaveAttribute('data-move-count', '0');
    expect(announcer).toHaveTextContent('Move taken back. White to move.');
    expect(screen.getByTestId('turn-indicator')).toHaveAttribute('data-turn', 'white');
  });

  it('asks one question at a time: the take-back first, then the draw', () => {
    const both: WebSocketMessage[] = [
      ...replied('black'),
      { type: 'draw_offered', by: 'white', ply: 2 },
      { type: 'takeback_requested', by: 'white', ply: 2 },
    ];
    const { rerender } = play(both);
    expect(screen.getByTestId('takeback-offer')).toBeInTheDocument();
    expect(screen.queryByTestId('draw-offer')).not.toBeInTheDocument();
    // Both are said
    expect(screen.getByTestId('draw-announcer')).toHaveTextContent('Your opponent offers a draw.');
    rerender([...both, { type: 'takeback_declined', by: 'black', ply: 2 }]);
    expect(screen.queryByTestId('takeback-offer')).not.toBeInTheDocument();
    expect(screen.getByTestId('draw-offer')).toBeInTheDocument();
  });

  it('has nothing to take back before the player’s first move', () => {
    play(started('black'));
    expect(takeBack()).toBeDisabled();
  });

  it('takes nothing while the connection is down', () => {
    render(gameScreenAt(fakeSocket(replied('white'), () => true, { status: 'reconnecting' })));
    expect(takeBack()).toBeDisabled();
  });
});
