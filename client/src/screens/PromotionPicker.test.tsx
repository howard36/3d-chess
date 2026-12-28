import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PieceType } from '../engine/pieces';
import PromotionPicker from './PromotionPicker';

const from = { x: 0, y: 3, z: 3 };
const to = { x: 0, y: 4, z: 4 };

/** The dialog over a Queen and a Knight, and what it was told. */
const open = () => {
  const onPick = vi.fn();
  const onCancel = vi.fn();
  render(
    <PromotionPicker
      choices={[PieceType.Queen, PieceType.Knight].map((promotion) => ({ from, to, promotion }))}
      color="white"
      onPick={onPick}
      onCancel={onCancel}
    />,
  );
  return { onPick, onCancel, veil: screen.getByRole('dialog').parentElement! };
};

it('cancels with Escape after a click on the card itself, off its buttons', async () => {
  const { onCancel } = open();
  // A click on its words would leave the focus on the page, out of Escape's reach
  await userEvent.click(screen.getByRole('heading', { name: 'Promote to' }));
  await userEvent.keyboard('{Escape}');
  expect(onCancel).toHaveBeenCalledOnce();
});

it("does nothing with the click of the tap that opened it, and answers the player's next", async () => {
  const { onPick, onCancel, veil } = open();
  const knight = screen.getByRole('button', { name: 'Knight' });
  // That tap was pressed on the board: its click comes with no press on the dialog
  for (const under of [veil, knight, screen.getByRole('button', { name: 'Cancel' })]) {
    // (false: its default, which would move the focus out of Escape's reach, is prevented)
    expect(fireEvent.mouseDown(under, { detail: 1 })).toBe(false);
    fireEvent.click(under, { detail: 1 });
  }
  expect(onPick).not.toHaveBeenCalled();
  expect(onCancel).not.toHaveBeenCalled();

  await userEvent.pointer({ keys: '[TouchA]', target: knight });
  expect(onPick).toHaveBeenCalledExactlyOnceWith({ from, to, promotion: PieceType.Knight });
  await userEvent.pointer({ keys: '[TouchA]', target: veil });
  expect(onCancel).toHaveBeenCalledOnce();
});

it('answers a click made without a pointer, as the keyboard and a screen reader make', () => {
  const { onPick } = open();
  screen.getByRole('button', { name: 'Knight' }).click();
  expect(onPick).toHaveBeenCalledOnce();
});
