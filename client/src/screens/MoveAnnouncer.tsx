import React from 'react';
import { announceLastMove, describeTurn } from '../game/announce';
import type { GameHistory, Turn } from '../game/history';

/**
 * Says each move as it lands, for screen readers, whatever the HUD shows:
 * "White bishop Ad2 takes pawn on Dd5. Check. Your move." A polite live
 * region, present from the moment the board is, so its first change is
 * announced too. A record that grows shorter (a move taken back) is said as
 * that, each time. data-last-move and data-move-count carry the latest move
 * of the record (as the server holds it) for tests and tools.
 */
const MoveAnnouncer: React.FC<{ history: GameHistory; seat: Turn | null }> = ({
  history,
  seat,
}) => {
  const { moveRecords } = history;
  const last = moveRecords[moveRecords.length - 1];
  // How many changes in a row, up to the last, made the record shorter
  const [seen, setSeen] = React.useState({ history, backs: 0 });
  if (seen.history !== history) {
    const shorter = moveRecords.length < seen.history.moveRecords.length;
    setSeen({ history, backs: shorter ? seen.backs + 1 : 0 });
  }
  const backs = seen.history === history ? seen.backs : 0;
  // Take-backs in a row have the same words, and a live region is said only
  // when its text changes: every second one ends in a space (a no-break one,
  // as a plain one at the end is dropped)
  const ending = backs % 2 === 0 ? '\u00a0' : '';
  // Nothing to say about the opening position; the pill says whose move it is
  const text = React.useMemo(
    () =>
      backs > 0
        ? `Move taken back. ${describeTurn(history, seat)}${ending}`
        : history.lastMove || history.gameOver
          ? announceLastMove(history, seat)
          : '',
    [history, seat, backs, ending],
  );
  return (
    <div
      className="sr-only"
      role="status"
      aria-live="polite"
      aria-atomic="true"
      data-testid="move-announcer"
      data-move-count={moveRecords.length}
      data-last-move={
        last ? `${last.from}-${last.to}${last.promotion ? `=${last.promotion}` : ''}` : undefined
      }
    >
      {text}
    </div>
  );
};

export default MoveAnnouncer;
