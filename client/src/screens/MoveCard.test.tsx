import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { Board } from '../engine';
import MoveCard from './MoveCard';

const card = (shown?: boolean) => (
  <MoveCard
    board={Board.setupStartingPosition()}
    color="white"
    canMove
    yourTurn
    onMove={() => {}}
    shown={shown}
  />
);

describe('MoveCard’s field', () => {
  it('is out of sight until it has focus, unless there is no board to play on', () => {
    const { rerender } = render(card());
    expect(screen.getByTestId('move-card')).toHaveAttribute('data-hidden', '');
    rerender(card(true));
    expect(screen.getByTestId('move-card')).not.toHaveAttribute('data-hidden');
  });

  it('stops sending the player to the latest move once the board shows it', async () => {
    const board = Board.setupStartingPosition();
    const at = (reviewing: boolean) => (
      <MoveCard
        board={board}
        color="white"
        canMove={false}
        yourTurn={false}
        reviewing={reviewing}
        onMove={() => {}}
      />
    );
    const { rerender } = render(at(true));
    await userEvent.type(screen.getByRole('textbox'), 'Bb1-Cb1{Enter}');
    expect(screen.getByText('Go to the latest move first.')).toBeInTheDocument();
    rerender(at(false));
    expect(screen.queryByText('Go to the latest move first.')).not.toBeInTheDocument();
  });
});
