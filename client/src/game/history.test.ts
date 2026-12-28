import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { deriveHistory } from './history';
import type { Turn } from './history';
import { Board, PieceType } from '../engine';
import { fromZXY } from '../engine/coords';
import type { MoveRecord, WebSocketMessage } from '../types/messages';

const snapshot = (moves: MoveRecord[], started = true): WebSocketMessage => ({
  type: 'game_state',
  color: 'white',
  started,
  moves,
});
const moveMade = (by: 'white' | 'black', from: string, to: string): WebSocketMessage => ({
  type: 'move_made',
  by,
  from,
  to,
});

describe('deriveHistory: the move record', () => {
  it('starts from the initial position with no moves', () => {
    const h = deriveHistory([]);
    expect(h.moveRecords).toEqual([]);
    expect(h.appliedMoveCount).toBe(0);
    expect(h.currentTurn).toBe('white');
    expect(h.lastMove).toBeUndefined();
    expect(h.replayFailedAt).toBeNull();
    expect(h.gameOver).toBeNull();
    expect(h.snapshot).toBeUndefined();
    expect(h.board.getPiece(fromZXY('Ba1'))).toEqual({ type: PieceType.Pawn, color: 'white' });
  });

  it('is the latest snapshot plus the move_made messages after it', () => {
    const messages: WebSocketMessage[] = [
      { type: 'game_start', color: 'white' },
      moveMade('white', 'Ba1', 'Ca1'), // superseded by the snapshot below
      snapshot([{ by: 'white', from: 'Ba1', to: 'Ca1' }]),
      moveMade('black', 'Dd5', 'Cd5'),
      { type: 'presence', color: 'black', online: true },
      moveMade('white', 'Ca1', 'Da1'),
    ];
    const h = deriveHistory(messages);
    expect(h.moveRecords).toMatchObject([
      { by: 'white', from: 'Ba1', to: 'Ca1' },
      { by: 'black', from: 'Dd5', to: 'Cd5' },
      { by: 'white', from: 'Ca1', to: 'Da1' },
    ]);
    expect(h.snapshot).toBe(messages[2]);
    expect(h.appliedMoveCount).toBe(3);
    expect(h.currentTurn).toBe('black');
    expect(h.board.getPiece(fromZXY('Da1'))).toEqual({ type: PieceType.Pawn, color: 'white' });
    expect(h.board.getPiece(fromZXY('Ba1'))).toBeNull();
    expect(h.lastMove).toEqual({
      move: { from: fromZXY('Ca1'), to: fromZXY('Da1'), promotion: undefined },
      moveCount: 3,
      capturedPiece: null,
    });
  });

  it('takes the last of several snapshots (each reconnect replays the whole history)', () => {
    const h = deriveHistory([
      snapshot([{ by: 'white', from: 'Ba1', to: 'Ca1' }]),
      moveMade('black', 'Dd5', 'Cd5'),
      snapshot([
        { by: 'white', from: 'Ba1', to: 'Ca1' },
        { by: 'black', from: 'Dd5', to: 'Cd5' },
      ]),
    ]);
    expect(h.appliedMoveCount).toBe(2);
    expect(h.currentTurn).toBe('white');
  });

  it('reports the captured piece of the last move', () => {
    // A white knight jumps onto a black pawn (legality is not checked on replay).
    const h = deriveHistory([moveMade('white', 'Ab1', 'Dd4')]);
    expect(h.lastMove?.capturedPiece).toEqual({ type: PieceType.Pawn, color: 'black' });
    expect(h.board.getPiece(fromZXY('Dd4'))).toEqual({ type: PieceType.Knight, color: 'white' });
  });

  it('applies promotions from the record', () => {
    const h = deriveHistory([
      snapshot([
        { by: 'white', from: 'Ba1', to: 'Da4' },
        { by: 'black', from: 'De5', to: 'Ce5' },
        { by: 'white', from: 'Da4', to: 'Ea5', promotion: 'U' }, // forward-up capture of the rook
      ]),
    ]);
    expect(h.replayFailedAt).toBeNull();
    expect(h.board.getPiece(fromZXY('Ea5'))).toEqual({ type: PieceType.Unicorn, color: 'white' });
    expect(h.lastMove?.capturedPiece).toEqual({ type: PieceType.Rook, color: 'black' });
    expect(h.lastMove?.move.promotion).toBe(PieceType.Unicorn);
  });
});

describe('deriveHistory: identity', () => {
  const played: WebSocketMessage[] = [
    { type: 'game_start', color: 'white' },
    moveMade('white', 'Ba1', 'Ca1'),
  ];

  it('returns the previous history unchanged when only non-move messages arrived', () => {
    const first = deriveHistory(played);
    const again = deriveHistory(
      [
        ...played,
        { type: 'presence', color: 'black', online: false },
        { type: 'error', code: 'wrong_turn', message: 'Not your turn' },
      ],
      first,
    );
    expect(again).toBe(first);
  });

  it('returns a new history when a move arrives', () => {
    const first = deriveHistory(played);
    const next = deriveHistory([...played, moveMade('black', 'Dd5', 'Cd5')], first);
    expect(next).not.toBe(first);
    expect(next.appliedMoveCount).toBe(2);
    expect(next.board).not.toBe(first.board);
  });

  it('returns a new history when a snapshot arrives, even with the same moves', () => {
    const first = deriveHistory(played);
    const next = deriveHistory(
      [...played, snapshot([{ by: 'white', from: 'Ba1', to: 'Ca1' }])],
      first,
    );
    expect(next).not.toBe(first);
    expect(next.moveRecords).toMatchObject([{ by: 'white', from: 'Ba1', to: 'Ca1' }]);
    expect(next.board.getPiece(fromZXY('Ca1'))).toEqual({ type: PieceType.Pawn, color: 'white' });
  });

  it('keeps its board and its end when a reconnect brings the same moves again', () => {
    // The knights out and back twice: the start stands for the third time
    const shuffle = ['Ab1-Cc1', 'Ed5-Cc5', 'Cc1-Ab1', 'Cc5-Ed5'];
    // Each snapshot parsed anew, as off the socket: no record is the same object
    const rejoined = () =>
      snapshot(
        [...shuffle, ...shuffle].map((m, i) => {
          const [from, to] = m.split('-');
          return { by: i % 2 ? 'black' : 'white', from, to };
        }),
      );
    const log = [rejoined()];
    const first = deriveHistory(log);
    expect(first.gameOver).toEqual({ result: 'repetition' });
    const applied = vi.spyOn(Board.prototype, 'applyMove');
    log.push(rejoined());
    const next = deriveHistory(log, first);
    const replayed = applied.mock.calls.length;
    applied.mockRestore();
    expect(replayed).toBe(0);
    expect(next.snapshot).toBe(log[1]);
    expect(next.board).toBe(first.board);
    expect(next.gameOver).toBe(first.gameOver);
    // ...and nothing more changes until the record does
    expect(deriveHistory([...log, { type: 'presence', color: 'black', online: true }], next)).toBe(
      next,
    );
  });

  it('starts over when a snapshot brings other moves, or fewer', () => {
    const first = deriveHistory([snapshot([{ by: 'white', from: 'Ba1', to: 'Ca1' }])]);
    const other = snapshot([{ by: 'white', from: 'Bb1', to: 'Cb1' }]);
    const next = deriveHistory([other], first);
    expect(next.board.getPiece(fromZXY('Ca1'))).toBeNull();
    expect(next.board.getPiece(fromZXY('Cb1'))).toEqual({ type: PieceType.Pawn, color: 'white' });
    // A move taken back: the record is shorter
    expect(deriveHistory([other, snapshot([])], next).appliedMoveCount).toBe(0);
  });

  it('carries on from the previous history as moves land, as a full replay would', () => {
    // A game with a capture in it, arriving one move at a time
    const moves: [Turn, string, string][] = [
      ['white', 'Ab1', 'Cb2'],
      ['black', 'Dd5', 'Cd5'],
      ['white', 'Cb2', 'Db4'], // the knight takes a pawn
      ['black', 'Dc5', 'Cc5'],
    ];
    const log: WebSocketMessage[] = [{ type: 'game_start', color: 'white' }];
    let h = deriveHistory(log);
    for (const [by, from, to] of moves) {
      const before = h;
      const board = before.board;
      const taken = { white: [...before.captured.white], black: [...before.captured.black] };
      log.push(moveMade(by, from, to));
      h = deriveHistory(log, before);
      const full = deriveHistory(log);
      expect(h.board).not.toBe(board);
      expect(h.appliedMoveCount).toBe(full.appliedMoveCount);
      expect(h.captured).toEqual(full.captured);
      expect(h.lastMove).toEqual(full.lastMove);
      expect(h.currentTurn).toBe(full.currentTurn);
      expect(h.gameOver).toEqual(full.gameOver);
      for (let i = 0; i < 125; i++) {
        const c = { x: Math.floor(i / 5) % 5, y: i % 5, z: Math.floor(i / 25) };
        expect(h.board.getPiece(c)).toEqual(full.board.getPiece(c));
      }
      // The previous history is left exactly as it was
      expect(before.board).toBe(board);
      expect(before.captured).toEqual(taken);
    }
    expect(h.captured.white).toEqual([PieceType.Pawn]);
    expect(h.lastMove?.capturedPiece).toBeNull();
  });

  it('stays frozen when moves arrive after an unplayable one', () => {
    const log: WebSocketMessage[] = [
      moveMade('white', 'Ba1', 'Ca1'),
      moveMade('black', 'Cc3', 'Dc3'), // Cc3 is empty
    ];
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const first = deriveHistory(log);
    expect(first.replayFailedAt).toBe(1);
    // Why, in the console: the move and the rules' own error
    expect(warn).toHaveBeenCalledWith(
      "Move 2 of the record can't be replayed:",
      expect.objectContaining({ from: 'Cc3', to: 'Dc3' }),
      expect.any(Error),
    );
    log.push(moveMade('white', 'Ca1', 'Da1'));
    const next = deriveHistory(log, first);
    expect(next.replayFailedAt).toBe(1);
    expect(next.appliedMoveCount).toBe(1);
    expect(next.board.getPiece(fromZXY('Da1'))).toBeNull();
    // Said once: the later derive stops at the same record without saying it again
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it('ignores a previous history built from a different record', () => {
    const other = deriveHistory([moveMade('white', 'Bb1', 'Cb1')]);
    const h = deriveHistory(played, other);
    expect(h).not.toBe(other);
    expect(h.board.getPiece(fromZXY('Ca1'))).toEqual({ type: PieceType.Pawn, color: 'white' });
  });
});

describe('deriveHistory: game over', () => {
  it('detects checkmate and names the winner', () => {
    // The corner mate from board.test.ts, reached by teleporting: replay does
    // not check legality, so the record only has to be shape-valid. White's
    // queen lands on Ee4 defended by a rook on Ee3; Black's king walks onto
    // Ee5, where every neighbour is one of its own pieces.
    const h = deriveHistory([
      snapshot([
        { by: 'white', from: 'Ac2', to: 'Ee4' },
        { by: 'black', from: 'Ec5', to: 'Ee5' },
        { by: 'white', from: 'Aa1', to: 'Ee3' },
      ]),
    ]);
    expect(h.replayFailedAt).toBeNull();
    expect(h.currentTurn).toBe('black');
    expect(h.gameOver).toEqual({ result: 'checkmate', winner: 'white' });
    // The mating move is written so
    expect(h.notation.map((n) => n.check)).toEqual(['', '', '#']);
  });

  it('is null while the game is on', () => {
    expect(deriveHistory([moveMade('white', 'Ba1', 'Ca1')]).gameOver).toBeNull();
  });
});

describe('deriveHistory: unplayable records', () => {
  // Each says why in the console, once
  let warn: MockInstance<typeof console.warn>;
  beforeEach(() => {
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    const said = warn.mock.calls.length;
    warn.mockRestore();
    expect(said).toBe(1);
  });

  it('freezes at the first record that cannot be applied', () => {
    const h = deriveHistory([
      snapshot([
        { by: 'white', from: 'Ba1', to: 'Ca1' },
        { by: 'black', from: 'Dd5', to: 'Cd5' },
        { by: 'white', from: 'Cc3', to: 'Dc3' }, // Cc3 is empty: no client could have made this
        { by: 'black', from: 'Cd5', to: 'Bd5' },
      ]),
    ]);
    expect(h.replayFailedAt).toBe(2);
    expect(h.appliedMoveCount).toBe(2);
    expect(h.currentTurn).toBe('white');
    expect(h.moveRecords).toHaveLength(4); // the record itself is still listed in full
    expect(h.board.getPiece(fromZXY('Cd5'))).toEqual({ type: PieceType.Pawn, color: 'black' });
    expect(h.lastMove?.moveCount).toBe(2);
    expect(h.gameOver).toBeNull();
  });

  it('freezes before a move that captures a king instead of throwing', () => {
    // Shape-valid and turn-correct, but a king capture leaves a position the
    // rules cannot evaluate (no king to find for check detection).
    const h = deriveHistory([
      snapshot([
        { by: 'white', from: 'Ba1', to: 'Ca1' },
        { by: 'black', from: 'Dd5', to: 'Cd5' },
        { by: 'white', from: 'Ac2', to: 'Ec5' }, // queen "captures" the black king
      ]),
    ]);
    expect(h.replayFailedAt).toBe(2);
    expect(h.appliedMoveCount).toBe(2);
    expect(h.currentTurn).toBe('white');
    expect(h.board.getPiece(fromZXY('Ec5'))).toEqual({ type: PieceType.King, color: 'black' });
    expect(h.board.getPiece(fromZXY('Ac2'))).toEqual({ type: PieceType.Queen, color: 'white' });
    expect(h.lastMove?.move.to).toEqual(fromZXY('Cd5'));
    expect(h.gameOver).toBeNull();
  });

  it('freezes at the capture even when the record continues past it', () => {
    // Nothing later in the record can be trusted once a king is gone, and
    // the side to move at the end may still have its king, so the check has
    // to happen at the capturing move itself.
    const h = deriveHistory([
      snapshot([
        { by: 'white', from: 'Ba1', to: 'Ca1' },
        { by: 'black', from: 'Dd5', to: 'Cd5' },
        { by: 'white', from: 'Ac2', to: 'Ec5' }, // captures the black king
        { by: 'black', from: 'Cd5', to: 'Bd5' },
      ]),
    ]);
    expect(h.replayFailedAt).toBe(2);
    expect(h.appliedMoveCount).toBe(2);
    expect(h.board.getPiece(fromZXY('Ec5'))).toEqual({ type: PieceType.King, color: 'black' });
  });

  it('freezes at the start when the first record captures a king', () => {
    const h = deriveHistory([moveMade('white', 'Ac2', 'Ec5')]);
    expect(h.replayFailedAt).toBe(0);
    expect(h.appliedMoveCount).toBe(0);
    expect(h.lastMove).toBeUndefined();
  });
});

describe('deriveHistory: the work a landing move costs', () => {
  it('applies only the new move', async () => {
    const { Board } = await import('../engine');
    const log: WebSocketMessage[] = [
      moveMade('white', 'Ba1', 'Ca1'),
      moveMade('black', 'Dd5', 'Cd5'),
      moveMade('white', 'Ca1', 'Da1'),
    ];
    const prev = deriveHistory(log);
    const applied = vi.spyOn(Board.prototype, 'applyMove');
    // Its notation asks no piece for its legal moves: no other black pawn reaches Bd5
    const legal = vi.spyOn(Board.prototype, 'generateLegalMoves');
    const next = deriveHistory([...log, moveMade('black', 'Cd5', 'Bd5')], prev);
    expect(applied).toHaveBeenCalledTimes(1);
    expect(legal).not.toHaveBeenCalled();
    // The earlier moves' notation is kept, not made anew: the move list's
    // blocks compare it by identity (MoveHistory.tsx) and redraw only the last
    expect(next.notation).toHaveLength(4);
    prev.notation.forEach((n, i) => expect(next.notation[i]).toBe(n));
    applied.mockRestore();
    legal.mockRestore();
  });

  it('applies only the moves a reconnect brings that it did not have', () => {
    const moves: MoveRecord[] = [
      { by: 'white', from: 'Ba1', to: 'Ca1' },
      { by: 'black', from: 'Dd5', to: 'Cd5' },
    ];
    const prev = deriveHistory([snapshot(moves)]);
    const landed: MoveRecord = { by: 'white', from: 'Ca1', to: 'Da1' };
    const rejoined = snapshot([...moves, landed].map((r) => ({ ...r })));
    const applied = vi.spyOn(Board.prototype, 'applyMove');
    const next = deriveHistory([snapshot(moves), rejoined], prev);
    const replayed = applied.mock.calls.length;
    applied.mockRestore();
    expect(replayed).toBe(1);
    expect(next.snapshot).toBe(rejoined);
    expect(next.appliedMoveCount).toBe(3);
    expect(next.board.getPiece(fromZXY('Da1'))).toEqual({ type: PieceType.Pawn, color: 'white' });
  });
});

describe('deriveHistory: the notation', () => {
  it('writes each applied move from the position before it', () => {
    const h = deriveHistory([
      snapshot([
        { by: 'white', from: 'Bb1', to: 'Cb1' },
        { by: 'black', from: 'Ed5', to: 'Cc5' },
        { by: 'white', from: 'Ab1', to: 'Ac3' },
      ]),
    ]);
    expect(h.notation.map((n) => [n.piece, n.from, n.to])).toEqual([
      [PieceType.Pawn, null, 'Cb1'],
      // Both of Black's knights reach Cc5, and both of White's Ac3
      [PieceType.Knight, 'Ed5', 'Cc5'],
      [PieceType.Knight, 'Ab1', 'Ac3'],
    ]);
  });

  it('writes the same move by move as replayed whole, and nothing past a move it could not play', () => {
    const records: MoveRecord[] = [
      { by: 'white', from: 'Bb1', to: 'Cb1' },
      { by: 'black', from: 'Ed5', to: 'Cc5' },
      { by: 'white', from: 'Ab1', to: 'Ac3' },
    ];
    let h = deriveHistory([snapshot([])]);
    const log: WebSocketMessage[] = [snapshot([])];
    for (const r of records) {
      log.push(moveMade(r.by, r.from, r.to));
      h = deriveHistory([...log], h);
    }
    expect(h.notation).toEqual(deriveHistory([snapshot(records)]).notation);
    // An empty square to move from: the record stops there
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const broken = deriveHistory([snapshot([...records, { by: 'black', from: 'Cc3', to: 'Cc2' }])]);
    expect(broken.replayFailedAt).toBe(3);
    expect(broken.notation).toHaveLength(3);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });
});

describe('deriveHistory: the draws', () => {
  const recordsOf = (moves: string[]): MoveRecord[] =>
    moves.map((m, i) => {
      const [from, to] = m.split('-');
      return { by: i % 2 ? 'black' : 'white', from, to };
    });
  // The knights out and back: the start stands again every four plies
  const shuffle = ['Ab1-Cc1', 'Ed5-Cc5', 'Cc1-Ab1', 'Cc5-Ed5'];

  it('draws the third time the same position stands, the same side to move', () => {
    const twice = deriveHistory([snapshot(recordsOf(shuffle))]);
    expect(twice.gameOver).toBeNull();
    expect(twice.sinceIrreversible).toHaveLength(5);
    const almost = deriveHistory([snapshot(recordsOf([...shuffle, ...shuffle.slice(0, 3)]))]);
    expect(almost.gameOver).toBeNull();
    const thrice = deriveHistory([snapshot(recordsOf([...shuffle, ...shuffle]))]);
    expect(thrice.gameOver).toEqual({ result: 'repetition' });
    expect(thrice.currentTurn).toBe('white');
  });

  it('reaches the same verdict move by move as replayed whole', () => {
    const records = recordsOf([...shuffle, ...shuffle]);
    let h = deriveHistory([snapshot([])]);
    const log: WebSocketMessage[] = [snapshot([])];
    for (const r of records) {
      log.push(moveMade(r.by, r.from, r.to));
      h = deriveHistory([...log], h);
    }
    expect(h.gameOver).toEqual({ result: 'repetition' });
    expect(h.sinceIrreversible).toEqual(deriveHistory([snapshot(records)]).sinceIrreversible);
  });

  it('forgets the positions before a capture or a pawn move', () => {
    // The pawn move in the middle: the start can never stand again
    const h = deriveHistory([
      snapshot(recordsOf([...shuffle, 'Ba1-Ca1', 'Ed5-Cc5', 'Ab1-Cc1', 'Cc5-Ed5', 'Cc1-Ab1'])),
    ]);
    expect(h.replayFailedAt).toBeNull();
    expect(h.gameOver).toBeNull();
    expect(h.sinceIrreversible).toHaveLength(5);
  });

  // Both sides trading everything off, down to the two kings: the last move,
  // Black's king taking White's last queen, leaves them alone
  const toBareKings: MoveRecord[] = [
    ...['Aa2-Da5', 'Ea4-Bd1', 'Ab1-Bd1', 'Ea5-Da5', 'Ab2-De5', 'Eb4-Bb1', 'Ac1-Bb1', 'Ec4-Bc1'],
    ...['Ac2-Bc1', 'Ed4-De5', 'Ad2-Dd5', 'Eb5-Dd5', 'Ae2-Db5', 'Da5-Db5', 'Bc1-Dc3', 'Db4-Dc3'],
    ...['Bd1-Cd3', 'Dc3-Cd3', 'Bd2-Cd3', 'Dd4-Cd3', 'Bc2-Bc3', 'Cd3-Bc3', 'Bb2-Bc3', 'De5-Bc3'],
    ...['Aa1-Aa4', 'Ee4-Aa4', 'Ae1-Ae5', 'Aa4-Ad1', 'Ae5-Ee5', 'Ad1-Be1', 'Ee5-Ed5', 'Ec5-Ed5'],
    ...['Be2-Ce2', 'Be1-Ce2', 'Ba1-Ca1', 'Bc3-Cb2', 'Ba2-Cb2', 'Ce2-Ac2', 'Bb1-Ac2', 'Db5-Db3'],
    ...['Cb2-Db3', 'Da4-Db3', 'Ac2-Bc2', 'Db3-Cb3', 'Bc2-Cb3', 'Dd5-Dc3', 'Cb3-Dc3', 'Ed5-Ee5'],
    ...['Dc3-Dc4', 'Dc5-Cc5', 'Dc4-Cc5', 'De4-De3', 'Ca1-Ca2', 'De3-De2', 'Ca2-Ca3', 'De2-De1'],
    ...['Ca3-Ca4', 'De1-Ce1', 'Ca4-Ca5', 'Ce1-Be1', 'Ca5-Da5', 'Be1-Ae1=Q', 'Da5-Ea5=Q'],
    ...['Ae1-Ea5', 'Cc5-Dc5', 'Ea5-Eb5', 'Dc5-Eb5'],
  ].map((m, i) => {
    const [from, to, promotion] = m.split(/[-=]/);
    return {
      by: i % 2 ? 'black' : 'white',
      from,
      to,
      ...(promotion && { promotion }),
    } as MoveRecord;
  });

  it('draws when only the two kings are left', () => {
    const before = deriveHistory([snapshot(toBareKings.slice(0, -1))]);
    expect(before.replayFailedAt).toBeNull();
    expect(before.gameOver).toBeNull();
    const h = deriveHistory([snapshot(toBareKings)]);
    expect(h.replayFailedAt).toBeNull();
    expect(h.captured.black[h.captured.black.length - 1]).toBe(PieceType.Queen);
    expect(h.gameOver).toEqual({ result: 'insufficient-material' });
    // ...and the same move by move
    const last = toBareKings[toBareKings.length - 1];
    const landed = deriveHistory(
      [snapshot(toBareKings.slice(0, -1)), moveMade(last.by, last.from, last.to)],
      before,
    );
    expect(landed.gameOver).toEqual({ result: 'insufficient-material' });
  });

  // Hard against itself (research/levels/selfplay.ts, game 221): on the last
  // move White's rook takes Black's last piece, leaving a rook and a unicorn
  // against the bare king
  const toDeadRookUnicorn = [
    ...['Bb1-Cb1', 'De5-Ce5', 'Ba1-Ca1', 'Ce5-Be5', 'Ad1-Cc1', 'Ed5-Dd3', 'Aa2-Ab3', 'Eb5-Cc5'],
    ...['Be2-Ce2', 'Da5-Ca5', 'Ad2-Aa5', 'Ca5-Ca4', 'Aa5-Cc5', 'Dd5-Cc5', 'Bd2-Cd2', 'Dd3-Cd5'],
    ...['Ca1-Ca2', 'Eb4-Ed2', 'Cb1-Cb2', 'Cd5-Bb5', 'Aa1-Ea1', 'Ec4-Eb4', 'Ae2-Bd3', 'Dd4-Dd3'],
    ...['Cd2-Dd3', 'Ed2-Dd3', 'Ea1-Da1', 'Bb5-Ab3', 'Ac2-Ab3', 'Ec5-Eb5', 'Ae1-Ae5', 'Db4-Db3'],
    ...['Da1-Dd1', 'Dd3-Ce3', 'Ab3-Ac3', 'Db3-Cb2', 'Bc2-Cb2', 'Ce3-Cc1', 'Ab1-Cc1', 'Ed4-Cb2'],
    ...['Bb2-Bb3', 'Ea4-Bd1', 'Dd1-Bd1', 'Cb2-Bc1', 'Bd1-Bc1', 'Eb5-Ec4', 'Ac3-Bb2', 'Eb4-Db3'],
    ...['Bd3-Cc2', 'Db3-Bd5', 'Ae5-Be5', 'Bd5-Be5', 'Bb2-Be5', 'Ee5-Be5', 'Cc2-Ee4', 'Dc4-Dc3'],
    ...['Ac1-Bc2', 'Ec4-Ec3', 'Ca2-Ca3', 'Ea5-Ea2', 'Bc2-Bb2', 'Da4-Ca3', 'Bb3-Ca3', 'Be5-Be2'],
    ...['Bb2-Cc3', 'Dc5-Dc4', 'Cc3-Cc4', 'Be2-Ba2', 'Ab2-Bc3', 'Dc3-Dc2', 'Cc1-De1', 'Ea2-Ee2'],
    ...['De1-Ec1', 'Ee2-Ea2', 'Cc4-Db5', 'Ec3-Dd4', 'Ee4-Cc2', 'Ca4-Ba4', 'Cc2-Bd3', 'Ba4-Ba3'],
    ...['Bd3-Cc4', 'Ea2-Ca2', 'Ec1-Eb3', 'Ba3-Aa3', 'Db5-Cb5', 'Dc2-Cc2', 'Bc1-Dc1', 'Dd4-Ec3'],
    ...['Ca3-Da3', 'Ba2-Ba3', 'Dc1-Dc4', 'Ca2-Ca5', 'Cb5-Db5', 'Ba3-Da3', 'Eb3-Cc3', 'Da3-Ca3'],
    ...['Cc3-Dc5', 'Ec3-Db2', 'Dc5-Ca5', 'Ca3-Ca5', 'Db5-Ca5', 'Db2-Cb3', 'Ca5-Cb5', 'Cc2-Bc2'],
    ...['Bc3-Cd2', 'Cc5-Bc5', 'Dc4-Ec4', 'Cb3-Cc3', 'Ec4-Ec2', 'Cc3-Cd2', 'Cb5-Bc5', 'Bc2-Bc1'],
    ...['Ec2-Ec1', 'Cd2-Be1', 'Ec1-Bc1', 'Be1-Cd1', 'Bc1-Ba1', 'Cd1-Bc2', 'Bc5-Bb4', 'Bc2-Cd2'],
    ...['Ba1-Ba3', 'De4-Ce4', 'Bb4-Cb3', 'Ce4-Be4', 'Ba3-Ca3', 'Be4-Be3', 'Ca3-Ca2', 'Cd2-Ce3'],
    ...['Cb3-Bb4', 'Be3-Be2', 'Ca2-Ca3', 'Ce3-Ce2', 'Ca3-Aa3', 'Ce2-Bd2', 'Bb4-Cb3', 'Be2-Be1'],
    ...['Aa3-Aa1', 'Be1-Ae1=B', 'Aa1-Ae1'],
  ].map((m, i) => {
    const [from, to, promotion] = m.split(/[-=]/);
    return {
      by: i % 2 ? 'black' : 'white',
      from,
      to,
      ...(promotion && { promotion }),
    } as MoveRecord;
  });

  it('draws when a bare king faces only material that can never mate', () => {
    const before = deriveHistory([snapshot(toDeadRookUnicorn.slice(0, -1))]);
    expect(before.replayFailedAt).toBeNull();
    expect(before.gameOver).toBeNull();
    const h = deriveHistory([snapshot(toDeadRookUnicorn)]);
    expect(h.replayFailedAt).toBeNull();
    expect(h.gameOver).toEqual({ result: 'insufficient-material' });
    // Black has only its king; White its king, a rook and a unicorn
    const left = (color: 'white' | 'black') => {
      const types: PieceType[] = [];
      for (let z = 0; z < 5; z++)
        for (let x = 0; x < 5; x++)
          for (let y = 0; y < 5; y++) {
            const p = h.board.getPiece({ x, y, z });
            if (p?.color === color) types.push(p.type);
          }
      return types.sort();
    };
    expect(left('black')).toEqual([PieceType.King]);
    expect(left('white')).toEqual([PieceType.King, PieceType.Rook, PieceType.Unicorn].sort());
  });

  /**
   * A hundred plies with no capture and no pawn move, no position three
   * times: each side moves its pieces about, the first move in the engine's
   * order that is neither and does not bring back a position seen twice.
   */
  const quietGame = async (plies: number, pawnAt?: number) => {
    const { Board } = await import('../engine');
    const { toZXY } = await import('../engine/coords');
    const { positionHash } = await import('../engine/draws');
    let board = Board.setupStartingPosition();
    const seen = new Map<number, number>();
    const moves: string[] = [];
    for (let ply = 0; ply < plies; ply++) {
      const color: Turn = ply % 2 ? 'black' : 'white';
      const next: Turn = color === 'white' ? 'black' : 'white';
      const legal = board.generateAllLegalMoves(color);
      const pick = legal.find((m) => {
        const pawn = board.getPiece(m.from)!.type === PieceType.Pawn;
        if (board.getPiece(m.to) || pawn !== (ply === pawnAt)) return false;
        const after = board.applyMove(m);
        return (seen.get(positionHash(after, next)) ?? 0) < 2 && after.hasLegalMove(next);
      })!;
      board = board.applyMove(pick);
      const key = positionHash(board, next);
      seen.set(key, (seen.get(key) ?? 0) + 1);
      moves.push(`${toZXY(pick.from)}-${toZXY(pick.to)}`);
    }
    return recordsOf(moves);
  };

  it('draws after fifty moves each with no capture and no pawn move', async () => {
    const game = await quietGame(100);
    expect(deriveHistory([snapshot(game.slice(0, 99))]).gameOver).toBeNull();
    const h = deriveHistory([snapshot(game)]);
    expect(h.sinceIrreversible).toHaveLength(101);
    expect(h.gameOver).toEqual({ result: 'fifty-moves' });
  });

  it('counts the fifty moves again from a pawn move', async () => {
    const game = await quietGame(100, 40);
    expect(deriveHistory([snapshot(game)]).gameOver).toBeNull();
    expect(deriveHistory([snapshot(game)]).sinceIrreversible).toHaveLength(60);
  });

  it('a mate stands, even on the move that would draw', async () => {
    const { Board } = await import('../engine');
    // The engine sees mate: the hundredth ply mates instead of drawing
    const mated = vi.spyOn(Board.prototype, 'isCheckmate').mockReturnValue(true);
    const h = deriveHistory([snapshot(await quietGame(100))]);
    expect(h.gameOver).toEqual({ result: 'checkmate', winner: 'black' });
    mated.mockRestore();
  });
});
