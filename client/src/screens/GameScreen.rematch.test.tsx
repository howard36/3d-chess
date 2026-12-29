import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation, useParams } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameSocket } from '../hooks/useGameSocket';
import type { WebSocketMessage } from '../types/messages';
import { getStoredRole } from '../lib/playerRole';
import GameScreen from './GameScreen';
import { fakeSocket } from './testSupport';

// No WebGL in jsdom: the board's canvas (GameView's lazy GameCanvas) is stubbed.
vi.mock('./GameCanvas', () => ({ default: () => <div data-testid="r3f-canvas" /> }));

/** Where the rematch led: the new game's page, and the state it was opened with. */
function Arrived() {
  const { gameId } = useParams();
  const { state } = useLocation();
  return (
    <p data-testid="arrived" data-state={JSON.stringify(state)}>
      {gameId}
    </p>
  );
}

const pageFor = (socket: GameSocket) => (
  <MemoryRouter initialEntries={['/game/OLD123']}>
    <Routes>
      <Route path="/game/OLD123" element={<GameScreen gameSocket={socket} />} />
      <Route path="/game/:gameId" element={<Arrived />} />
      <Route path="/" element={<p data-testid="home" />} />
    </Routes>
  </MemoryRouter>
);

// White resigned: the game is over, its card up at once (reopened)
const over = (rematch?: Extract<WebSocketMessage, { type: 'game_state' }>['rematch']) =>
  ({
    type: 'game_state',
    color: 'white',
    started: true,
    moves: [{ by: 'white', from: 'Aa2', to: 'Aa3' }],
    ending: { result: 'resignation', winner: 'black' },
    ...(rematch ? { rematch } : {}),
  }) satisfies WebSocketMessage;

const go = () => screen.getByTestId('rematch-go');

describe('GameScreen: a rematch against a friend', () => {
  beforeEach(() => localStorage.setItem('3dchess:role:OLD123', 'white'));
  afterEach(() => localStorage.clear());

  it('offers one from the result card, with the review under it and the way home at the top', () => {
    const send = vi.fn(() => true);
    render(pageFor(fakeSocket([over()], send)));
    const card = screen.getByRole('dialog', { name: 'You lose' });
    expect(screen.queryByRole('button', { name: 'Play again' })).not.toBeInTheDocument();
    expect(go()).toHaveAccessibleName('Rematch');
    expect(go()).toHaveFocus();
    expect(within(card).getByRole('button', { name: 'Review' })).toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: 'Home' })).toBeNull();
    act(() => go().click());
    expect(send).toHaveBeenCalledWith({ type: 'offer_rematch' });
    // Behind the card, the board screen's own way home
    act(() => screen.getByRole('button', { name: 'Close' }).click());
    act(() => screen.getByRole('button', { name: 'Home' }).click());
    expect(screen.getByTestId('home')).toBeInTheDocument();
  });

  it('waits on its own offer, the button kept and the focus on it', () => {
    const send = vi.fn(() => true);
    const { rerender } = render(pageFor(fakeSocket([over()], send)));
    const button = go();
    rerender(pageFor(fakeSocket([over(), { type: 'rematch_offered', by: 'white' }], send)));
    expect(go()).toBe(button);
    expect(go()).toHaveFocus();
    expect(go()).toHaveAccessibleName('Rematch offered');
    expect(go()).toHaveAttribute('aria-disabled', 'true');
    act(() => go().click());
    expect(send).not.toHaveBeenCalled();
    expect(screen.getByTestId('rematch-announcer')).toHaveTextContent('Rematch offered.');
  });

  it("answers the opponent's offer", () => {
    const send = vi.fn(() => true);
    render(pageFor(fakeSocket([over({ by: 'black' })], send)));
    expect(go()).toHaveAccessibleName('Accept rematch');
    act(() => go().click());
    expect(send).toHaveBeenLastCalledWith({ type: 'accept_rematch' });
    act(() => screen.getByRole('button', { name: 'Decline' }).click());
    expect(send).toHaveBeenLastCalledWith({ type: 'decline_rematch' });
    expect(screen.getByRole('button', { name: 'Review' })).toBeInTheDocument();
  });

  it('says an offer and a refusal to a screen reader while the result card is up', () => {
    const { rerender } = render(pageFor(fakeSocket([over()])));
    // There, and empty, before the offer: a live region is said as it changes
    const region = screen.getByTestId('rematch-announcer');
    expect(region).toBeEmptyDOMElement();
    // Not in the page behind the card, which no screen reader reaches
    expect(region.closest('[inert]')).toBeNull();
    // ...but the card's own, for a browser that shows only an open modal
    expect(screen.getByRole('dialog')).toHaveAttribute('aria-owns', region.id);

    rerender(pageFor(fakeSocket([over(), { type: 'rematch_offered', by: 'black' }])));
    expect(region).toHaveTextContent('Rematch offered.');
    rerender(pageFor(fakeSocket([over({ by: 'white', declined: true })])));
    expect(region).toHaveTextContent('Rematch declined.');
    // The card put away, it is the same region, not another with the same words
    act(() => screen.getByRole('button', { name: 'Close' }).click());
    expect(screen.getByTestId('rematch-announcer')).toBe(region);
    expect(region.closest('[inert]')).toBeNull();
  });

  it('leaves the rematch unsaid under the notice of another tab taking the seat', () => {
    render(pageFor(fakeSocket([over({ by: 'black' })], () => true, { status: 'replaced' })));
    expect(screen.getByTestId('rematch-announcer').closest('[inert]')).not.toBeNull();
  });

  it('turns to the review once its own offer is declined', () => {
    render(pageFor(fakeSocket([over({ by: 'white', declined: true })])));
    expect(screen.getByTestId('rematch-declined')).toHaveTextContent('Rematch declined');
    expect(go()).toHaveAccessibleName('Review');
    expect(go()).toHaveFocus();
    expect(screen.getByTestId('rematch-announcer')).toHaveTextContent('Rematch declined.');
    expect(screen.getAllByRole('button', { name: 'Review' })).toHaveLength(1);
    act(() => go().click());
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps the review below the tower once declined, until it has begun', () => {
    render(pageFor(fakeSocket([over({ by: 'white', declined: true })])));
    act(() => screen.getByRole('button', { name: 'Close' }).click());
    expect(go()).toHaveAccessibleName('Review');
    act(() => go().click());
    // Begun: only the refusal stays below the tower
    expect(screen.queryByTestId('rematch-go')).toBeNull();
    expect(screen.getByTestId('rematch-declined')).toBeInTheDocument();
  });

  it("offers one again after declining the opponent's", () => {
    render(pageFor(fakeSocket([over({ by: 'black', declined: true })])));
    expect(go()).toHaveAccessibleName('Rematch');
  });

  it.each([
    // The offer's side, and the button in focus that goes when it is declined
    ['black', 'Decline'],
    ['white', 'Review'],
  ] as const)('closes with Escape once %s\'s offer is declined and "%s" gone', async (by, name) => {
    const { rerender } = render(pageFor(fakeSocket([over({ by })])));
    const card = screen.getByRole('dialog');
    const button = screen.getByRole('button', { name });
    act(() => button.focus());
    if (name === 'Decline') await userEvent.keyboard('{Enter}');
    const decliner = by === 'white' ? 'black' : 'white';
    rerender(pageFor(fakeSocket([over({ by }), { type: 'rematch_declined', by: decliner }])));
    expect(button).not.toBeInTheDocument();
    // On the card, where an Enter still held presses nothing
    expect(card).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(card).not.toBeInTheDocument();
  });

  it('sends nothing while the connection is down', () => {
    const send = vi.fn(() => true);
    render(pageFor(fakeSocket([over({ by: 'black' })], send, { status: 'reconnecting' })));
    expect(go()).toHaveAttribute('aria-disabled', 'true');
    act(() => go().click());
    act(() => screen.getByRole('button', { name: 'Decline' }).click());
    expect(send).not.toHaveBeenCalled();
  });

  it('opens the rematch at once when it begins, in the other colour', () => {
    const { rerender } = render(pageFor(fakeSocket([over({ by: 'white' })])));
    rerender(
      pageFor(fakeSocket([over({ by: 'white' }), { type: 'rematch_started', gameId: 'NEW456' }])),
    );
    expect(screen.getByTestId('arrived')).toHaveTextContent('NEW456');
    expect(screen.getByTestId('arrived')).toHaveAttribute(
      'data-state',
      '{"rematch":true,"color":"black"}',
    );
    expect(getStoredRole('NEW456')).toBe('black');
  });

  it('waits for the player to join a rematch begun before the page opened', () => {
    render(pageFor(fakeSocket([over({ by: 'black', gameId: 'NEW456' })])));
    expect(screen.queryByTestId('arrived')).not.toBeInTheDocument();
    expect(go()).toHaveAccessibleName('Join rematch');
    act(() => go().click());
    expect(screen.getByTestId('arrived')).toHaveTextContent('NEW456');
    expect(getStoredRole('NEW456')).toBe('black');
  });

  it('takes its seat in the rematch even when the seat could not be stored', () => {
    const send = vi.fn(() => true);
    render(
      <MemoryRouter
        initialEntries={[{ pathname: '/game/NEW456', state: { rematch: true, color: 'black' } }]}
      >
        <Routes>
          <Route path="/game/:gameId" element={<GameScreen gameSocket={fakeSocket([], send)} />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'rejoin_game', gameId: 'NEW456', color: 'black' }),
    );
    expect(send).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'look_game' }));
  });

  it('keeps the rematch below the tower once the card is put away', () => {
    const send = vi.fn(() => true);
    render(pageFor(fakeSocket([over({ by: 'black' })], send)));
    act(() => screen.getByRole('button', { name: 'Close' }).click());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByTestId('rematch')).toHaveAttribute('data-bar');
    expect(go()).not.toHaveFocus();
    act(() => go().click());
    expect(send).toHaveBeenLastCalledWith({ type: 'accept_rematch' });
  });
});
