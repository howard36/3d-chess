import React from 'react';
import type { Move } from '../engine';
import type { Turn } from '../game/history';
import { PieceGlyph } from './PieceGlyph';
import { focusFromCode } from '../lib/focus';

interface PromotionPickerProps {
  /** The legal promotion moves for the clicked square, one per piece. */
  choices: Move[];
  /** The player's colour: the pieces are drawn in their army's material. */
  color: Turn;
  onPick: (move: Move) => void;
  onCancel: () => void;
}

/**
 * Asks which piece a pawn becomes. Shown over the board when a pawn is moved
 * onto a promotion square; the move is only sent once a piece is picked.
 * Escape, Cancel or a press on the veil around the card cancels.
 */
const PromotionPicker: React.FC<PromotionPickerProps> = ({ choices, color, onPick, onCancel }) => {
  const firstButton = React.useRef<HTMLButtonElement | null>(null);
  React.useEffect(() => {
    focusFromCode(firstButton.current);
  }, []);
  // A finger's tap on the board acts as it lifts (three/useTouchIntent.ts), so
  // the click the browser makes of the tap that opened this comes after it, and
  // lands on whatever of the dialog is under the finger. Until a press has begun
  // on the dialog, a pointer's click is that one, and does nothing here. (A click
  // from the keyboard or a screen reader has no press, and detail 0.)
  const pressed = React.useRef(false);

  return (
    <div
      className="hud-veil"
      style={{ zIndex: 1001 }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onCancel();
      }}
      onPointerDown={() => {
        pressed.current = true;
      }}
      onMouseDown={(e) => {
        // The opening tap's own would take the focus off the first piece
        if (!pressed.current) e.preventDefault();
      }}
      onClickCapture={(e) => {
        if (!pressed.current && e.detail > 0) e.stopPropagation();
      }}
      // Clicking the veil cancels, like Escape
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div
        className="hud-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="promotion-title"
        // A click on the card keeps the focus in it, within Escape's reach
        tabIndex={-1}
      >
        <h2 id="promotion-title" className="hud-eyebrow">
          Promote to
        </h2>
        <div className="hud-tiles">
          {choices.map((move, i) => (
            <button
              key={move.promotion}
              ref={i === 0 ? firstButton : undefined}
              className="hud-tile"
              onClick={() => onPick(move)}
            >
              {move.promotion && <PieceGlyph type={move.promotion} color={color} size={30} />}
              <span>{move.promotion}</span>
            </button>
          ))}
        </div>
        <button className="button-link" onClick={onCancel}>
          <span className="caps">Cancel</span>
        </button>
      </div>
    </div>
  );
};

export default PromotionPicker;
