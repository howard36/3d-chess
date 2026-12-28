import { Color } from 'three';
import { LEVEL_COLORS } from './palette';

// How solid the boards are, and what their squares are made of. Four looks to
// choose between on the preview (?boards=solid, squares, glass or slate); the
// first is the game's.

interface BoardLook {
  /** The share of what lies behind it that a board covers. */
  cover: number;
  /** How much of its level's colour a square carries. */
  tint: number;
  /**
   * A piece seen through a board shows its whole square, ruled round, rather
   * than a soft patch of it (pieces.tsx, footing).
   */
  wholeSquares?: boolean;
}

const LOOKS: Record<string, BoardLook> = {
  solid: { cover: 0.9, tint: 0.85 },
  squares: { cover: 0.9, tint: 0.85, wholeSquares: true },
  glass: { cover: 0.6, tint: 0.85 },
  slate: { cover: 0.9, tint: 0.12 },
};

export const BOARD_LOOK: BoardLook =
  LOOKS[new URLSearchParams(globalThis.location?.search).get('boards') ?? ''] ?? LOOKS.solid;

/** The luminance of a light square and of a dark one (linear light). */
const LIGHT = 0.02;
const DARK = 0.0036;

const luminance = (c: Color) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
/** The levels' mean luminance: a square of a level of that light has LIGHT or DARK itself. */
const MEAN = LEVEL_COLORS.reduce((sum, c) => sum + luminance(new Color(c)), 0) / 5;

/**
 * A square's colour on level `z` as seen: a cool slate turned toward the
 * level's colour, at its luminance. Blue and violet look brighter than they
 * measure and the top's sky blue duller, so a level's squares lean a little
 * toward its own colour's luminance, and all five checkers look alike.
 */
const squareColor = (z: number, value: number) => {
  const tint = new Color(LEVEL_COLORS[z]);
  const c = new Color('#8f98ad').lerp(tint, BOARD_LOOK.tint);
  return c.multiplyScalar((value * (luminance(tint) / MEAN) ** 0.35) / luminance(c));
};

/** Each level's two squares, A to E. */
export const SQUARES = LEVEL_COLORS.map((_, z) => ({
  light: squareColor(z, LIGHT),
  dark: squareColor(z, DARK),
}));
