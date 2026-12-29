import { Color } from 'three';
import { LEVEL_COLORS } from './palette';

// What the boards' squares are made of, shared by the boards (plates.tsx) and
// the light the pieces throw on them (pieces.tsx).

/** The share of what lies behind it that a board covers. */
export const COVER = 0.9;

/** The hairlines between the squares: how much of their colour shows, and their width (squares). */
export const LINE = 0.35;
export const LINE_WIDTH = 0.011;

/** How much of its level's colour a square carries, the rest a cool slate. */
const TINT = 0.85;
/** The luminance of a light square and of a dark one (linear light). */
const LIGHT = 0.02;
const DARK = 0.0036;
/**
 * How much lighter a square is where a piece's light falls on it, in L*: the
 * same step on a dark square as on a light one, so no piece seems to glow
 * more than another.
 */
const LIT = 5;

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

/** L* (CIE 1976) of a luminance, and back. */
export const lightness = (y: number) => (y > 0.008856 ? 116 * Math.cbrt(y) - 16 : 903.3 * y);
const luminanceAt = (l: number) => (l > 8 ? ((l + 16) / 116) ** 3 : l / 903.3);

const lit = (c: Color) => {
  const y = luminance(c);
  return c.clone().multiplyScalar(luminanceAt(lightness(y) + LIT) / y);
};

/** Each level's two squares, A to E, and the same two with a piece's light on them. */
export const SQUARES = LEVEL_COLORS.map((_, z) => {
  const [light, dark] = [squareColor(z, LIGHT), squareColor(z, DARK)];
  return { light, dark, lightLit: lit(light), darkLit: lit(dark) };
});
