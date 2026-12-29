import { Board } from '../engine/board';
import { fromZXY, toZXY } from '../engine/coords';
import { insufficientMaterial } from '../engine/draws';
import { moveFromMessage } from '../engine/protocol';
import { PieceType } from '../engine/pieces';
import type { Piece } from '../engine/pieces';
import {
  BLACK,
  BLACK_SIDE,
  CELLS,
  CX,
  CY,
  CZ,
  EXPERT_WEIGHTS,
  KING,
  LEVEL_WEIGHTS,
  PAWN,
  Position,
  QUEEN,
  ROOK,
  TERMS,
  WHITE_SIDE,
  cellOf,
  moveCaptured,
  movePromotion,
} from './position';
import type { WireMove } from './position';

// The search's board must play by exactly the engine's rules: compared with
// the engine on every position of many random games, move lists as sets.

const TYPE_CODE: Record<PieceType, number> = {
  [PieceType.Pawn]: 1,
  [PieceType.Knight]: 2,
  [PieceType.Bishop]: 3,
  [PieceType.Rook]: 4,
  [PieceType.Unicorn]: 5,
  [PieceType.Queen]: 6,
  [PieceType.King]: 7,
};

const engineMoves = (board: Board, color: 'white' | 'black') =>
  board
    .generateAllLegalMoves(color)
    .map(
      (m) => `${toZXY(m.from)}-${toZXY(m.to)}${m.promotion ? '=' + m.promotion.slice(0, 2) : ''}`,
    )
    .sort();

const PROMO_NAME: Record<number, string> = {
  2: 'Kn',
  3: 'Bi',
  4: 'Ro',
  5: 'Un',
  6: 'Qu',
};
const positionMoves = (pos: Position) => {
  const out = new Int32Array(256);
  const n = pos.legalMoves(out);
  return [...out.subarray(0, n)]
    .map((m) => {
      const r = Position.record(m);
      const promo = movePromotion(m);
      return `${r.from}-${r.to}${promo ? '=' + PROMO_NAME[promo] : ''}`;
    })
    .sort();
};

/** A seeded generator, so a failure reproduces. */
const rng = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 2 ** 32;
};

it('agrees with the engine on every position of random games', () => {
  const random = rng(7);
  let positions = 0;
  for (let game = 0; game < 40; game++) {
    let board = Board.setupStartingPosition();
    const pos = Position.start();
    const records: WireMove[] = [];
    for (let ply = 0; ply < 120; ply++) {
      const color = ply % 2 === 0 ? 'white' : 'black';
      expect(pos.side).toBe(ply % 2 === 0 ? WHITE_SIDE : BLACK_SIDE);
      const expected = engineMoves(board, color);
      expect(positionMoves(pos)).toEqual(expected);
      expect(pos.inCheck()).toBe(board.inCheck(color));
      expect(pos.insufficientMaterial()).toBe(insufficientMaterial(board));
      positions++;
      if (expected.length === 0) break;
      // Prefer captures now and then, so games reach thin endgames
      const out = new Int32Array(256);
      const n = pos.legalMoves(out);
      const captures = [...out.subarray(0, n)].filter((m) => moveCaptured(m));
      const pool = captures.length && random() < 0.4 ? captures : [...out.subarray(0, n)];
      const move = pool[Math.floor(random() * pool.length)];
      const record = Position.record(move);
      records.push(record);
      board = board.applyMove(moveFromMessage({ by: color, ...record }));
      pos.make(move);
    }
    // Replaying the record lands on the same position
    const replayed = Position.fromRecords(records);
    expect(replayed.hashLo).toBe(pos.hashLo);
    expect([...replayed.board]).toEqual([...pos.board]);
  }
  expect(positions).toBeGreaterThan(2000);
  // Thousands of positions, each checked against the engine: a few seconds
  // with coverage on a busy runner
}, 30_000);

it('calls material that can never mate a draw exactly when the engine does', () => {
  // The search reads it from its kept material sums and the side with
  // something left, the engine from the board
  const { Rook: R, Bishop: B, Knight: N, Unicorn: U, Queen: Q, Pawn: P } = PieceType;
  const cases: [PieceType[], PieceType[], boolean][] = [
    [[], [], true],
    [[R], [], true],
    [[B], [], true],
    [[N], [], true],
    [[U], [], true],
    [[U, R], [], true],
    [[U, B], [], true],
    [[U, N], [], true],
    [[U, U], [], true],
    [[Q], [], false],
    [[P], [], false],
    [[R, R], [], false],
    [[R, B], [], false],
    [[R, N], [], false],
    [[B, B], [], false],
    [[B, N], [], false],
    [[N, N], [], false],
    [[U, Q], [], false],
    [[U, P], [], false],
    [[U, R, B], [], false],
    [[U, U, N], [], false],
    [[R], [R], false],
    [[U], [N], false],
  ];
  // Squares for the pieces, clear of both kings
  const spots: [number, number, number][] = [
    [2, 2, 2],
    [1, 3, 1],
    [3, 1, 3],
  ];
  for (const [army, other, dead] of cases) {
    for (const color of ['white', 'black'] as const) {
      const enemy = color === 'white' ? 'black' : 'white';
      const pieces: [number, number, number, Piece][] = [
        [0, 0, 0, { type: PieceType.King, color }],
        [4, 4, 4, { type: PieceType.King, color: enemy }],
        ...army.map((type, i) => [...spots[i], { type, color }] as [number, number, number, Piece]),
        ...other.map(
          (type) => [0, 4, 2, { type, color: enemy }] as [number, number, number, Piece],
        ),
      ];
      // A pawn stands where it can move: White's on level B, Black's on level D
      for (const p of pieces)
        if (p[3].type === PieceType.Pawn) p[2] = p[3].color === 'white' ? 1 : 3;
      const board = new Board();
      const pos = new Position();
      for (const [x, y, z, piece] of pieces) {
        board.setPiece({ x, y, z }, piece);
        pos.board[cellOf(x, y, z)] = TYPE_CODE[piece.type] | (piece.color === 'black' ? BLACK : 0);
      }
      pos.reset(WHITE_SIDE);
      const label = `${color} ${army.join('+') || 'king'} against ${other.join('+') || 'king'}`;
      expect([pos.insufficientMaterial(), insufficientMaterial(board)], label).toEqual([
        dead,
        dead,
      ]);
    }
  }
});

it('turns dead when the bare king takes a piece, as the engine does', () => {
  // White's rook and bishop can mate; Black's king takes the bishop, leaving a lone rook
  for (const color of ['white', 'black'] as const) {
    const other = color === 'white' ? 'black' : 'white';
    const pieces: [number, number, number, Piece][] = [
      [2, 2, 2, { type: PieceType.Bishop, color }],
      [0, 4, 0, { type: PieceType.Rook, color }],
      [0, 0, 4, { type: PieceType.King, color }],
      [3, 3, 3, { type: PieceType.King, color: other }],
    ];
    let board = new Board();
    const pos = new Position();
    for (const [x, y, z, piece] of pieces) {
      board.setPiece({ x, y, z }, piece);
      pos.board[cellOf(x, y, z)] = TYPE_CODE[piece.type] | (piece.color === 'black' ? BLACK : 0);
    }
    pos.reset(other === 'white' ? WHITE_SIDE : BLACK_SIDE);
    expect([pos.insufficientMaterial(), insufficientMaterial(board)], color).toEqual([
      false,
      false,
    ]);
    const take = pos.findMove({ from: 'Dd4', to: 'Cc3' });
    expect(take).not.toBe(0);
    board = board.applyMove(moveFromMessage({ by: other, ...Position.record(take) }));
    pos.make(take);
    expect([pos.insufficientMaterial(), insufficientMaterial(board)], `${color} taken`).toEqual([
      true,
      true,
    ]);
  }
});

/** The sums evaluate() reads at the position's ply, and as a fresh count over its pieces. */
const termsKept = (pos: Position) => [
  ...pos.terms.subarray(pos.ply * TERMS, (pos.ply + 1) * TERMS),
];
const termsCounted = (pos: Position, fresh = new Position(pos.w)) => {
  fresh.board.set(pos.board);
  fresh.reset(pos.side);
  return [...fresh.terms.subarray(0, TERMS)];
};

it.each([
  ['the levels’', LEVEL_WEIGHTS],
  ['the expert’s', EXPERT_WEIGHTS],
])(
  'keeps the sums %s numbers read, and finds a move illegal or a check, as a fresh look would',
  (_, weights) => {
    // Every move the rules allow but for the king's safety, from each position
    // of random games: the sums kept against a count over the pieces, and
    // make()'s verdict against looking for an attack on the king. Compared in
    // plain code and counted on one board, over 50,000 moves: expect() and a
    // new board for each would take most of the test's time.
    const random = rng(11);
    const out = new Int32Array(512);
    const fresh = new Position(weights);
    let made = 0;
    let illegal = 0;
    let gaveCheck = 0;
    for (let game = 0; game < 12; game++) {
      const pos = Position.start(weights);
      for (let ply = 0; ply < 160; ply++) {
        const n = pos.generate(out, 0);
        const legal: number[] = [];
        const wrong: object[] = [];
        for (let i = 0; i < n; i++) {
          const side = pos.side;
          const quiet = !moveCaptured(out[i]) && !movePromotion(out[i]);
          const checks = quiet && pos.givesCheck(out[i]);
          const ok = pos.make(out[i]);
          const k = pos.king[side];
          if (ok !== (k < 0 || !pos.attacked(k, side ^ 1)))
            wrong.push({ ...Position.record(out[i]), make: ok });
          // givesCheck() sees, before the move, what inCheck() finds after it
          if (quiet) {
            if (checks !== pos.inCheck())
              wrong.push({ ...Position.record(out[i]), givesCheck: checks });
            if (checks) gaveCheck++;
          }
          const kept = termsKept(pos);
          const counted = termsCounted(pos, fresh);
          if (kept.some((sum, t) => sum !== counted[t]))
            wrong.push({ ...Position.record(out[i]), kept: `${kept}`, counted: `${counted}` });
          if (ok) legal.push(out[i]);
          else illegal++;
          made++;
          pos.unmake(out[i]);
        }
        expect(wrong, `game ${game}, ply ${ply}`).toEqual([]);
        if (legal.length === 0) break;
        const captures = legal.filter((m) => moveCaptured(m));
        const pool = captures.length && random() < 0.5 ? captures : legal;
        pos.make(pool[Math.floor(random() * pool.length)]);
        expect(termsKept(pos)).toEqual(termsCounted(pos));
      }
    }
    expect(made).toBeGreaterThan(50_000);
    expect(gaveCheck).toBeGreaterThan(500);
    expect(illegal).toBeGreaterThan(500);
  },
  30_000,
);

it.each([
  ['the levels’', LEVEL_WEIGHTS],
  ['the expert’s', EXPERT_WEIGHTS],
])(
  'keeps the sums %s numbers read through a promotion, a capture of the king and a pass',
  (_, weights) => {
    const pos = new Position(weights);
    pos.board[cellOf(0, 0, 0)] = KING;
    pos.board[cellOf(4, 0, 4)] = KING | BLACK;
    pos.board[cellOf(2, 4, 3)] = PAWN;
    pos.board[cellOf(1, 4, 4)] = ROOK | BLACK;
    // Near the black king, so its capture has pressure to clear
    pos.board[cellOf(4, 0, 2)] = ROOK;
    pos.reset(WHITE_SIDE);
    const out = new Int32Array(256);
    const n = pos.generate(out, 0);
    let promotions = 0;
    for (let i = 0; i < n; i++) {
      pos.make(out[i]);
      expect(termsKept(pos)).toEqual(termsCounted(pos));
      if (movePromotion(out[i])) promotions++;
      pos.unmake(out[i]);
    }
    expect(promotions).toBe(10);
    // White's rook takes the king (a line no legal game reaches)
    const take = pos.generate(out, 0);
    const king = [...out.subarray(0, take)].find((m) => moveCaptured(m) === (KING | BLACK))!;
    pos.make(king);
    expect(pos.king[BLACK_SIDE]).toBe(-1);
    expect(termsKept(pos)).toEqual(termsCounted(pos));
    pos.makeNull();
    expect(termsKept(pos)).toEqual(termsCounted(pos));
  },
);

it('takes back every move exactly, hash included', () => {
  const pos = Position.fromRecords([
    { from: 'Bc2', to: 'Cc2' },
    { from: 'Dc4', to: 'Cc4' },
  ]);
  const before = { board: [...pos.board], lo: pos.hashLo, hi: pos.hashHi, king: [...pos.king] };
  const out = new Int32Array(256);
  const n = pos.generate(out, 0);
  for (let i = 0; i < n; i++) {
    pos.make(out[i]);
    pos.unmake(out[i]);
    expect([...pos.board]).toEqual(before.board);
    expect([pos.hashLo, pos.hashHi]).toEqual([before.lo, before.hi]);
    expect([...pos.king]).toEqual(before.king);
  }
  pos.makeNull();
  expect(pos.side).toBe(BLACK_SIDE);
  pos.unmakeNull();
  expect([pos.hashLo, pos.side]).toEqual([before.lo, WHITE_SIDE]);
});

const shuffle: WireMove[] = [
  { from: 'Ab1', to: 'Cc1' },
  { from: 'Ed5', to: 'Cc5' },
  { from: 'Cc1', to: 'Ab1' },
  { from: 'Cc5', to: 'Ed5' },
];

it('hashes a position the same however it was reached', () => {
  const a = Position.fromRecords(shuffle);
  const start = Position.start();
  expect([a.hashLo, a.hashHi]).toEqual([start.hashLo, start.hashHi]);
});

it('hashes by all 64 bits, the two halves independent', () => {
  // A position's hash is its pieces' keys XORed together, so it can take as
  // many values as the keys span bits. Were each key's high half a fixed
  // linear function of its low half (as a generator linear in its bits, such
  // as xorshift, makes them), the keys would span 32 bits, and boards would
  // share a hash once in 2^32 where it should be 2^64: the search's tables,
  // which check the high half against a slot the low half picks, would then
  // check only the low half's remaining bits.
  const basis: bigint[] = [];
  for (const piece of [1, 2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 13, 14, 15]) {
    for (let c = 0; c < CELLS; c++) {
      const pos = new Position();
      pos.board[c] = piece;
      pos.reset(WHITE_SIDE);
      let v = (BigInt(pos.hashHi >>> 0) << 32n) | BigInt(pos.hashLo >>> 0);
      // Reduced by the basis so far, highest bit first: what is left is new
      for (const b of basis) if ((v ^ b) < v) v ^= b;
      if (v) {
        basis.push(v);
        basis.sort((x, y) => (x < y ? 1 : -1));
      }
    }
  }
  expect(basis.length).toBe(64);
});

it('calls a position drawn the third time it stands, or the second inside a search', () => {
  // The position after the first move, standing for the second time
  const twice = Position.fromRecords([...shuffle, shuffle[0]]);
  // In the game: not yet a draw...
  expect(twice.repeated()).toBe(false);
  // ...but it is for a search from before its first time (it can be repeated
  // once more); from that first time on, it is only the game's second
  expect(twice.repeated(0)).toBe(true);
  expect(twice.repeated(1)).toBe(false);
  const thrice = Position.fromRecords([...shuffle, ...shuffle]);
  expect(thrice.repeated()).toBe(true);
  expect(Position.start().repeated()).toBe(false);
});

it('counts the plies since a capture or a pawn move, and forgets the positions before', () => {
  const pos = Position.fromRecords(shuffle.slice(0, 3));
  expect(pos.halfmoves).toBe(3);
  // A pawn move starts the count again: the start can never stand again
  pos.make(pos.findMove({ from: 'Dd4', to: 'Cd4' }));
  expect(pos.halfmoves).toBe(0);
  for (const m of [
    { from: 'Ab1', to: 'Cc1' },
    { from: 'Cc5', to: 'Ed5' },
    { from: 'Cc1', to: 'Ab1' },
    { from: 'Ed5', to: 'Cc5' },
  ]) {
    const move = pos.findMove(m);
    expect(move).not.toBe(0);
    pos.make(move);
  }
  expect(pos.halfmoves).toBe(4);
  // Back where the pawn move left it: a repeat for a search from before then
  expect(pos.repeated(3)).toBe(true);
  expect(pos.repeated(4)).toBe(false);
  pos.makeNull();
  expect(pos.halfmoves).toBe(0);
  pos.unmakeNull();
  expect(pos.halfmoves).toBe(4);
  // Set up directly, part way to the fifty moves
  const set = Position.start();
  set.reset(WHITE_SIDE, 99);
  expect(set.halfmoves).toBe(99);
  set.make(set.findMove({ from: 'Ab1', to: 'Cc1' }));
  expect(set.halfmoves).toBe(100);
});

it('keeps the record of a game of any length', () => {
  // Far more plies than the record holds at first
  const pos = Position.start();
  const played: number[] = [];
  for (let i = 0; i < 300; i++) {
    played.push(pos.findMove(shuffle[i % 4]));
    pos.make(played[i]);
  }
  expect(pos.ply).toBe(300);
  expect(pos.halfmoves).toBe(300);
  expect(pos.repeated()).toBe(true);
  for (let i = 299; i >= 0; i--) pos.unmake(played[i]);
  expect([pos.ply, pos.hashLo, pos.halfmoves]).toEqual([0, Position.start().hashLo, 0]);
});

it('promotes to every piece, the queen first, and names promotions on the wire', () => {
  const pos = new Position();
  pos.board[cellOf(0, 0, 0)] = KING;
  pos.board[cellOf(4, 0, 4)] = KING | BLACK;
  pos.board[cellOf(2, 4, 3)] = PAWN;
  pos.reset(WHITE_SIDE);
  const out = new Int32Array(64);
  const n = pos.legalMoves(out);
  const promotions = [...out.subarray(0, n)].filter((m) => movePromotion(m));
  expect(promotions.map((m) => movePromotion(m))[0]).toBe(QUEEN);
  expect(promotions.map((m) => Position.record(m).promotion).sort()).toEqual([
    'B',
    'N',
    'Q',
    'R',
    'U',
  ]);
  const queen = pos.findMove({ from: 'Dc5', to: 'Ec5', promotion: 'Q' });
  expect(queen).not.toBe(0);
  pos.make(queen);
  expect(pos.board[cellOf(2, 4, 4)]).toBe(QUEEN);
  expect(pos.findMove({ from: 'Aa1', to: 'Ea1' })).toBe(0);
});

it('finds every move of an army whose ten pawns are all queens', () => {
  // White's 21 pieces where a search for the most moves put them, and Black's king out of check
  const army: [PieceType, string][] = [
    [PieceType.Queen, 'Ab1 Bb3 Bc3 Bd3 Cb4 Cd5 Da2 Dc2 Dd2 Dd4 Ec4'],
    [PieceType.Rook, 'Ae5 Ee1'],
    [PieceType.Bishop, 'Ba3 Be3'],
    [PieceType.Knight, 'Ac3 Cc1'],
    [PieceType.Unicorn, 'Bd1 De2'],
    [PieceType.King, 'Db2'],
  ];
  const board = new Board();
  const pos = new Position();
  for (const [type, squares] of army) {
    for (const at of squares.split(' ').map(fromZXY)) {
      board.setPiece(at, { type, color: 'white' });
      pos.board[cellOf(at.x, at.y, at.z)] = TYPE_CODE[type];
    }
  }
  const alone = fromZXY('Ea5');
  board.setPiece(alone, { type: PieceType.King, color: 'black' });
  pos.board[cellOf(alone.x, alone.y, alone.z)] = KING | BLACK;
  pos.reset(WHITE_SIDE);
  const moves = board
    .generateAllLegalMoves('white')
    .map(({ from, to }): WireMove => ({ from: toZXY(from), to: toZXY(to) }));
  expect(moves).toHaveLength(469);
  expect(moves.filter((move) => pos.findMove(move) === 0)).toEqual([]);
});

it('throws on a record it cannot play', () => {
  expect(() => Position.fromRecords([{ from: 'Aa1', to: 'Ea1' }])).toThrow(/Illegal/);
});

it('numbers cells as the engine does', () => {
  for (let c = 0; c < CELLS; c++) {
    expect(cellOf(CX[c], CY[c], CZ[c])).toBe(c);
  }
  const coord = fromZXY('Cb4');
  expect(cellOf(coord.x, coord.y, coord.z)).toBe(2 * 25 + 1 * 5 + 3);
  // Codes line up with the engine's pieces
  const piece: Piece = { type: PieceType.King, color: 'white' };
  expect(TYPE_CODE[piece.type]).toBe(KING);
});
