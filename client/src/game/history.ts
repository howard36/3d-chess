// The played game, derived from the socket's message log.
//
// The client never mutates a board: it replays the move record from the fixed
// starting position (ARCHITECTURE.md, "Event-sourced client state"). The record is the
// LATEST game_state snapshot plus the move_made messages after it — every
// reconnect replays the full history in a fresh snapshot that supersedes the
// earlier ones, so counting older messages again would duplicate moves.

import { Board, PieceType } from '../engine';
import type { Move, Piece } from '../engine';
import {
  FIFTY_MOVE_PLIES,
  REPETITIONS,
  hashAfter,
  insufficientMaterial,
  positionHash,
} from '../engine/draws';
import { moveFromMessage } from '../engine/protocol';
import { notateMove } from './notation';
import type { MoveNotation } from './notation';
import { otherSide, turnAfter } from './sides';
import type { GameState, MoveMade, MoveRecord, WebSocketMessage } from '../types/messages';

export type Turn = 'white' | 'black';

export interface GameOver {
  /**
   * Mate, or one of the draws: no legal move without being in check,
   * material that can never mate (engine/draws.ts), the same position for the third time, or
   * fifty moves each with no capture and no pawn move (engine/draws.ts). The replay finds only these; the
   * players' own ending, a resignation or an agreed draw, comes from the log
   * beside it (ending.ts).
   */
  result:
    | 'checkmate'
    | 'stalemate'
    | 'insufficient-material'
    | 'repetition'
    | 'fifty-moves'
    | 'resignation'
    | 'agreement';
  /** The side that delivered mate, or whose opponent resigned; absent for a draw. */
  winner?: Turn;
}

export interface LastMove {
  move: Move;
  /** Moves applied so far; increments exactly once per new move. */
  moveCount: number;
  /** Piece that stood on move.to before the move, if the move captured. */
  capturedPiece: Piece | null;
}

export interface GameHistory {
  /** The latest game_state snapshot, if this log holds one. */
  snapshot: GameState | undefined;
  /** The full move record: the snapshot's moves plus every move_made after it. */
  moveRecords: MoveRecord[];
  /** Position after the last applied move. */
  board: Board;
  /** How many of `moveRecords` were applied (all of them unless replay failed). */
  appliedMoveCount: number;
  /** White moves first; alternates with each applied move. */
  currentTurn: Turn;
  lastMove: LastMove | undefined;
  /**
   * The pieces each side has taken, in the order taken: what stood on each
   * applied move's destination (a promoted piece counts as what it became).
   */
  captured: Record<Turn, PieceType[]>;
  /**
   * How the record writes each applied move (game/notation.ts), move `n` at
   * `n - 1`: worked out as each move is replayed, from the position before it.
   */
  notation: readonly MoveNotation[];
  /**
   * Index of the first record this client could not replay, or null. The
   * server records any shape-valid, turn-correct move without checking
   * legality, so a buggy or version-skewed client can have written a move
   * this engine can't apply, or one that captures a king and so leaves a
   * position the rules can't evaluate. Stopping there keeps the game viewable
   * at the last good position instead of throwing mid-render.
   */
  replayFailedAt: number | null;
  /**
   * The positions since the last capture or pawn move, oldest first, the
   * current one last (each a hash of the pieces and the side to move): the only
   * stretch in which a position can stand again, since neither can be taken
   * back. Its length less one is the plies played towards the fifty-move draw.
   */
  sinceIrreversible: readonly number[];
  /** Null while the game is on, or when replay failed (the position shown is not final). */
  gameOver: GameOver | null;
}

/** The record in the log: the latest game_state (if any) and the move_made messages after it. */
const locateRecord = (messages: WebSocketMessage[]) => {
  let snapshot: GameState | undefined;
  const tail: MoveMade[] = [];
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.type === 'game_state') {
      snapshot = m;
      break;
    }
    if (m.type === 'move_made') tail.push(m);
  }
  tail.reverse();
  const moveRecords: MoveRecord[] = [...(snapshot?.moves ?? []), ...tail];
  return { snapshot, moveRecords };
};

/**
 * Whether two entries of the record are the same move. A message of the log
 * is itself from one derive to the next; a reconnect's snapshot brings every
 * move again as a new object, compared by what it says.
 */
const sameMove = (a: MoveRecord, b: MoveRecord) =>
  a === b || (a.by === b.by && a.from === b.from && a.to === b.to && a.promotion === b.promotion);

/**
 * How the game stands after the last move. A mate ends it even on the move
 * that would also complete a repetition or the fifty moves, as in chess.
 */
const gameOverAt = (board: Board, turn: Turn, positions: readonly number[]): GameOver | null => {
  if (board.isCheckmate(turn)) {
    return { result: 'checkmate', winner: otherSide(turn) };
  }
  if (board.isStalemate(turn)) return { result: 'stalemate' };
  // Only a capture or a promotion (a pawn move) can leave too little to mate
  if (positions.length === 1 && insufficientMaterial(board)) {
    return { result: 'insufficient-material' };
  }
  const now = positions[positions.length - 1];
  if (positions.filter((p) => p === now).length >= REPETITIONS) return { result: 'repetition' };
  if (positions.length - 1 >= FIFTY_MOVE_PLIES) return { result: 'fifty-moves' };
  return null;
};

/** The records a replay stopped at that the console has been told about. */
const saidUnplayable = new WeakSet<MoveRecord>();

/**
 * Derives the game from the message log.
 *
 * Pass the previous result to get it back unchanged (same object) when the
 * move record has not changed — a presence or error message must not rebuild
 * the board, both because the replay is wasted work and because consumers key
 * off the board's identity (the 3D board clears its selection when the
 * position it was made against is replaced). A reconnect's snapshot of the
 * same moves gives a new history around the same board and game end, whose
 * identity the result card keys off (once put away, it stays away).
 */
export function deriveHistory(
  messages: WebSocketMessage[],
  prev?: GameHistory | null,
): GameHistory {
  const { snapshot, moveRecords } = locateRecord(messages);
  const carriesOn =
    !!prev &&
    prev.moveRecords.length <= moveRecords.length &&
    prev.moveRecords.every((r, i) => sameMove(r, moveRecords[i]));
  if (carriesOn && prev.moveRecords.length === moveRecords.length) {
    return prev.snapshot === snapshot ? prev : { ...prev, snapshot };
  }

  // Replay from the starting position, or carry on from `prev` when this
  // record only adds moves to the one it was made from (a move landing):
  // its boards are never touched, and new moves give new boards
  const extending = carriesOn && prev.replayFailedAt === null;
  let board = extending ? prev.board : Board.setupStartingPosition();
  let lastMove = extending ? prev.lastMove : undefined;
  const captured: Record<Turn, PieceType[]> = extending
    ? { white: [...prev.captured.white], black: [...prev.captured.black] }
    : { white: [], black: [] };
  const notation: MoveNotation[] = extending ? [...prev.notation] : [];
  let replayFailedAt: number | null = null;
  let appliedMoveCount = extending ? prev.appliedMoveCount : 0;
  const positions = extending
    ? [...prev.sinceIrreversible]
    : [positionHash(board, turnAfter(appliedMoveCount))];
  for (let i = appliedMoveCount; i < moveRecords.length; i++) {
    try {
      const move = moveFromMessage(moveRecords[i]);
      const next = board.applyMove(move);
      // The rules evaluate a position by finding each king (check detection),
      // so a record that captured one is unplayable from that move on.
      next.findKing('white');
      next.findKing('black');
      const taken = board.getPiece(move.to);
      const note = notateMove(board, move, next);
      if (taken) captured[turnAfter(i)].push(taken.type);
      // A capture or a pawn move can't be undone: no earlier position can stand again
      const hash = hashAfter(positions[positions.length - 1], board, next, move);
      if (taken || board.getPiece(move.from)?.type === PieceType.Pawn) positions.length = 0;
      positions.push(hash);
      notation.push(note);
      board = next;
      appliedMoveCount = i + 1;
      lastMove = { move, moveCount: appliedMoveCount, capturedPiece: taken };
    } catch (error) {
      // The page says only that the record can't be replayed: the console says
      // why, once per failing record (every later derive replays it again)
      if (!saidUnplayable.has(moveRecords[i])) {
        saidUnplayable.add(moveRecords[i]);
        console.warn(`Move ${i + 1} of the record can't be replayed:`, moveRecords[i], error);
      }
      replayFailedAt = i;
      break;
    }
  }

  const gameOver =
    replayFailedAt === null ? gameOverAt(board, turnAfter(appliedMoveCount), positions) : null;
  // The move that mates is written so ("#" for its "+")
  if (gameOver?.result === 'checkmate' && notation.length > 0) {
    notation[notation.length - 1] = { ...notation[notation.length - 1], check: '#' };
  }

  return {
    snapshot,
    moveRecords,
    board,
    appliedMoveCount,
    currentTurn: turnAfter(appliedMoveCount),
    lastMove,
    captured,
    notation,
    replayFailedAt,
    sinceIrreversible: positions,
    gameOver,
  };
}
