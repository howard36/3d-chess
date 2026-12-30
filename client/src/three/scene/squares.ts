import { Color } from 'three';
import { LEVEL_COLORS } from './palette';

// What the boards are made of, shared by the boards (plates.tsx) and what of
// them crosses the pieces behind them (veil.ts).

/**
 * The share of what lies behind it that a board hides: enough that the nearest
 * checker leads where boards overlap (five clear ones add up to a plaid),
 * little enough that the squares of the ones beneath read plainly.
 */
export const COVER = 0.3;

/** The hairlines between the squares: how strongly they show, and their width (squares). */
export const LINE = 0.6;
export const LINE_WIDTH = 0.011;

/**
 * What a board gives off of its squares' light. The part they all share (a
 * dark square's) says nothing and adds up from board to board, so it is kept
 * low; what the light squares give off beyond it is the checker.
 */
const SHARED = 0.5;
const CHECKER = 0.8;

/** How much of its level's colour a square carries, the rest a cool slate. */
const TINT = 0.85;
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
  const c = new Color('#8f98ad').lerp(tint, TINT);
  return c.multiplyScalar((value * (luminance(tint) / MEAN) ** 0.35) / luminance(c));
};

/**
 * Each level's light and dark square, A to E, as the display shows them
 * (sRGB-encoded): the boards are laid over one another in those values, as
 * everything see-through is (post/pipeline.ts).
 */
export const SQUARES = LEVEL_COLORS.map((_, z) => {
  const dark = squareColor(z, DARK).convertLinearToSRGB();
  const beyond = squareColor(z, LIGHT).convertLinearToSRGB().sub(dark).multiplyScalar(CHECKER);
  dark.multiplyScalar(SHARED);
  return { light: beyond.add(dark), dark };
});
