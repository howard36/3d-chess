import { Color } from 'three';
import { LEVEL_COLORS } from './palette';

// What the boards' squares are made of, shared by the boards (plates.tsx) and
// the light the pieces throw on them (pieces.tsx).

/** The hairlines' width (squares). */
export const LINE_WIDTH = 0.011;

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
export const SQUARES = LEVEL_COLORS.map((_, z) => ({
  light: squareColor(z, LIGHT).convertLinearToSRGB(),
  dark: squareColor(z, DARK).convertLinearToSRGB(),
}));
