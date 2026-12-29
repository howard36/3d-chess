// How see-through the tower is, in five numbers a player can turn (the
// tutorial's sliders, screens/learn/BoardLook.tsx). They are uniforms every
// board and piece on the page shares, so a change shows in the next frame and
// links no program. Kept in this browser, so a look tried in the tutorial is
// the look of its games too. No three.js here: the tutorial's card, which
// loads before the scene, reads it.

export interface Look {
  /** The share of what lies behind it that a board lets through, squares and lines. */
  boards: number;
  /** The share of a piece behind it that a board lets through. */
  pieces: number;
  /** How far a board's light squares stand off its dark ones (1: as squares.ts makes them). */
  checker: number;
  /** How strongly the hairlines between the squares show. */
  lines: number;
  /** The light added to the square a piece stands on (display values). */
  squares: number;
}

/**
 * The game's look. A board hides half of the squares behind it: enough that
 * the nearest checker leads where boards overlap (five clear ones add up to a
 * plaid), little enough that the squares of the ones beneath still read.
 */
export const LOOK: Readonly<Look> = {
  boards: 0.5,
  pieces: 0.7,
  checker: 0.8,
  lines: 0.6,
  squares: 0.14,
};

/** The least and most each may be set to. */
export const LOOK_RANGE: Readonly<Record<keyof Look, readonly [number, number]>> = {
  boards: [0, 0.9],
  pieces: [0.3, 1],
  checker: [0, 1.5],
  lines: [0, 1],
  squares: [0, 0.4],
};

const KEYS = Object.keys(LOOK) as (keyof Look)[];
const STORED = '3dchess:look';

/** `from`'s numbers, each within its range; the game's own where it has none. */
const within = (from: Partial<Record<keyof Look, unknown>>): Look => {
  const look = { ...LOOK };
  for (const k of KEYS) {
    const v = from[k];
    const [least, most] = LOOK_RANGE[k];
    if (typeof v === 'number' && Number.isFinite(v)) look[k] = Math.min(Math.max(v, least), most);
  }
  return look;
};

const stored = (): Look => {
  try {
    return within(JSON.parse(localStorage.getItem(STORED) ?? '{}') ?? {});
  } catch {
    // No storage, or nothing readable in it
    return { ...LOOK };
  }
};

let look: Readonly<Look> = stored();

/** The look as the shaders read it (what a board hides, not what it lets through). */
export const lookUniforms = {
  uCover: { value: 0 },
  uVeil: { value: 0 },
  uChecker: { value: 0 },
  uLine: { value: 0 },
  uSquare: { value: 0 },
};
const apply = () => {
  lookUniforms.uCover.value = 1 - look.boards;
  lookUniforms.uVeil.value = 1 - look.pieces;
  lookUniforms.uChecker.value = look.checker;
  lookUniforms.uLine.value = look.lines;
  lookUniforms.uSquare.value = look.squares;
};
apply();

const listeners = new Set<() => void>();

/** The look now: the same object until it changes. */
export const getLook = () => look;

/** Calls `listener` whenever the look changes; returns the way to stop. */
export const onLook = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** Changes what `change` names, on every board on the page, and keeps it for the next visit. */
export const setLook = (change: Partial<Look>) => {
  look = within({ ...look, ...change });
  apply();
  try {
    if (KEYS.every((k) => look[k] === LOOK[k])) localStorage.removeItem(STORED);
    else localStorage.setItem(STORED, JSON.stringify(look));
  } catch {
    // Not kept, but shown
  }
  listeners.forEach((l) => l());
};
