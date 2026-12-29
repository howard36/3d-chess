// Which way each of the expert's own terms counts (evaluate.ts), shown by two
// positions that differ in what the term is about and not by the sum itself,
// so tuning the numbers (numbers.ts) leaves these standing.

import { evaluate } from './evaluate';
import {
  BISHOP,
  BLACK,
  BLACK_SIDE,
  EXPERT_WEIGHTS,
  KING,
  KNIGHT,
  PAWN,
  Position,
  QUEEN,
  ROOK,
  WHITE_SIDE,
  cellOf,
} from './position';

type Piece = [x: number, y: number, z: number, code: number];

/** The least one position must be better than the other by, in centipawns: more than rounding or a square of room makes. */
const CLEAR = 10;

/** What the expert makes of a position with White to move, set up from White's side... */
const asWhite = (pieces: Piece[]) => {
  const pos = new Position(EXPERT_WEIGHTS);
  for (const [x, y, z, code] of pieces) pos.board[cellOf(x, y, z)] = code;
  pos.reset(WHITE_SIDE);
  return evaluate(pos);
};
/** ...and of the same turned through the cube's centre, the colours swapped and Black to move. */
const asBlack = (pieces: Piece[]) => {
  const pos = new Position(EXPERT_WEIGHTS);
  for (const [x, y, z, code] of pieces) pos.board[cellOf(4 - x, 4 - y, 4 - z)] = code ^ BLACK;
  pos.reset(BLACK_SIDE);
  return evaluate(pos);
};

describe.each([
  ['White', asWhite],
  ['Black', asBlack],
])('the expert, playing %s', (_, judge) => {
  // Queens, rooks and bishops for both sides, none where a pawn below attacks it
  const army: Piece[] = [
    [2, 1, 0, QUEEN],
    [1, 0, 0, ROOK],
    [3, 0, 0, ROOK],
    [1, 1, 0, BISHOP],
    [3, 1, 0, BISHOP],
    [2, 3, 4, QUEEN | BLACK],
    [2, 4, 3, ROOK | BLACK],
    [3, 4, 4, ROOK | BLACK],
    [2, 2, 4, BISHOP | BLACK],
    [3, 3, 4, BISHOP | BLACK],
  ];

  it('likes its king beside its pawns', () => {
    // The king on one side of the board or the other, the enemy in the middle files
    const king = (x: number) =>
      judge([
        [x, 0, 0, KING],
        [0, 0, 1, PAWN],
        [0, 1, 0, PAWN],
        [0, 1, 1, PAWN],
        [1, 1, 0, PAWN],
        [2, 4, 4, KING | BLACK],
        [2, 4, 3, QUEEN | BLACK],
        [2, 3, 4, ROOK | BLACK],
        [2, 3, 3, ROOK | BLACK],
        [2, 4, 2, KNIGHT | BLACK],
        [2, 2, 4, BISHOP | BLACK],
      ]);
    expect(king(0) - king(4)).toBeGreaterThan(CLEAR);
  });

  it('likes its pieces near the enemy king', () => {
    // The enemy king on the side where they stand or across the board from them
    const enemyKing = (x: number) =>
      judge([
        [2, 0, 0, KING],
        [0, 3, 2, QUEEN],
        [0, 3, 3, KNIGHT],
        [0, 4, 3, KNIGHT],
        [0, 4, 2, ROOK],
        [0, 2, 3, BISHOP],
        [0, 3, 4, BISHOP],
        [x, 4, 4, KING | BLACK],
      ]);
    expect(enemyKing(0) - enemyKing(4)).toBeGreaterThan(CLEAR);
  });

  it('likes a pawn that attacks a piece', () => {
    // The pawn on the file beside the queen's, or on the far one
    const pawn = (x: number) =>
      judge([
        [2, 0, 0, KING],
        [x, 2, 2, PAWN],
        [1, 3, 2, QUEEN | BLACK],
        [2, 4, 4, KING | BLACK],
      ]);
    expect(pawn(0) - pawn(4)).toBeGreaterThan(CLEAR);
  });

  it('likes its king at home among queens and pieces, and in the middle without them', () => {
    const king = (at: [number, number, number], others: Piece[]) =>
      judge([
        [...at, KING],
        [0, 1, 1, PAWN],
        [4, 3, 3, PAWN | BLACK],
        [2, 4, 4, KING | BLACK],
        ...others,
      ]);
    expect(king([2, 0, 0], army) - king([2, 2, 2], army)).toBeGreaterThan(CLEAR);
    expect(king([2, 2, 2], []) - king([2, 0, 0], [])).toBeGreaterThan(CLEAR);
  });

  it('likes a pawn pushed on more as the board empties', () => {
    const gain = (others: Piece[]) => {
      const pawn = (y: number, z: number) =>
        judge([
          [2, 0, 0, KING],
          [0, y, z, PAWN],
          [4, 3, 3, PAWN | BLACK],
          [2, 4, 4, KING | BLACK],
          ...others,
        ]);
      return pawn(4, 3) - pawn(1, 1);
    };
    expect(gain(army)).toBeGreaterThan(CLEAR);
    expect(gain([]) - gain(army)).toBeGreaterThan(CLEAR);
  });
});

it('likes having the move, in the even position a game starts from', () => {
  for (const side of [WHITE_SIDE, BLACK_SIDE]) {
    const pos = Position.start(EXPERT_WEIGHTS);
    pos.reset(side);
    expect(evaluate(pos)).toBeGreaterThan(CLEAR);
  }
});
