import type { Rect } from '../scene/damage';

// How far a change in the scene reaches through the post pipeline's passes
// (pipeline.ts): a frame drawn in part changed only `rect` of the scene's
// picture, so each pass need only be worked out where that rect can show in
// it, and the rest of its target still holds the last frame's, which a whole
// frame would work out again to the same values.

/** A rect of the canvas as a pass's target holds it, `by` times smaller, grown by `pad` of its texels. */
const shrink = (r: Rect, by: number, pad: number, width: number, height: number): Rect => {
  const x = Math.max(0, Math.floor(r.x / by) - pad);
  const y = Math.max(0, Math.floor(r.y / by) - pad);
  return {
    x,
    y,
    w: Math.min(width, Math.ceil((r.x + r.w) / by) + pad) - x,
    h: Math.min(height, Math.ceil((r.y + r.h) / by) + pad) - y,
  };
};

/** The rect round two (or the second alone). */
export const cover = (a: Rect | null, b: Rect): Rect => {
  if (!a) return b;
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    w: Math.max(a.x + a.w, b.x + b.w) - x,
    h: Math.max(a.y + a.h, b.y + b.h) - y,
  };
};

interface Size {
  width: number;
  height: number;
}

/** Where each pass must be worked out again: bloom's sizes on the way down, on the way up, and the canvas. */
interface Reach {
  down: Rect[];
  up: Rect[];
  finish: Rect;
}

/**
 * The reach of a change in `rect` (px of the scene's picture, `full`) through
 * bloom's `levels`, the first a quarter of the picture and each half the last.
 * Two texels of the target round what a pass reads cover its taps (a texel or
 * one and a half off, each blended with its neighbours).
 */
export const reachOf = (rect: Rect, full: Size, levels: Size[]): Reach => {
  const down: Rect[] = [];
  levels.forEach(({ width, height }, i) => {
    down.push(
      i === 0 ? shrink(rect, 4, 1, width, height) : shrink(down[i - 1], 2, 1, width, height),
    );
  });
  const up = [...down];
  for (let i = levels.length - 2; i >= 0; i--)
    up[i] = cover(down[i], shrink(up[i + 1], 0.5, 3, levels[i].width, levels[i].height));
  return { down, up, finish: cover(rect, shrink(up[0], 0.25, 4, full.width, full.height)) };
};
