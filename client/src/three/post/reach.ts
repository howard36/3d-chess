import type { Rect } from '../scene/damage';
import { TAPS } from './shaders';

// How far a change in the scene reaches through the post pipeline's passes
// (pipeline.ts): a frame drawn in part changed only `rect` of the scene's
// picture, so each pass need only be worked out where that rect can show in
// it, and the rest of its target still holds the last frame's, which a whole
// frame would work out again to the same values.

/** What a tap may be out by where a GPU rounds it, in texels. */
const SLACK = 1 / 64;

/**
 * Along one axis, which of a pass's `to` texels read any of `[start, end)` of
 * the `from` it reads: one's taps lie up to `tap` texels off its middle, each
 * blended from the two texels nearest it.
 */
const span = (start: number, end: number, from: number, to: number, tap: number) => {
  const by = to / from;
  const off = tap + 0.5 + SLACK;
  return [
    Math.max(0, Math.ceil((start - off) * by - 0.5)),
    Math.min(to, Math.ceil((end + off) * by - 0.5)),
  ];
};

/** What of a pass's target a change in `r` of what it reads shows in. */
const spread = (r: Rect, from: Size, to: Size, tap: number): Rect => {
  const [x, right] = span(r.x, r.x + r.w, from.width, to.width, tap);
  const [y, top] = span(r.y, r.y + r.h, from.height, to.height, tap);
  return { x, y, w: right - x, h: top - y };
};

/** The rect round two. */
const cover = (a: Rect, b: Rect): Rect => {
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
export interface Reach {
  down: Rect[];
  up: Rect[];
  finish: Rect;
}

/**
 * The reach of a change in `rect` (px of the scene's picture, `full`) through
 * bloom's `levels`, the first a quarter of the picture and each half the last:
 * to the texel, as every one more is worked out in every frame at rest.
 */
export const reachOf = (rect: Rect, full: Size, levels: Size[]): Reach => {
  const down: Rect[] = [];
  levels.forEach((level, i) => {
    down.push(
      i === 0
        ? spread(rect, full, level, TAPS.bright)
        : spread(down[i - 1], levels[i - 1], level, TAPS.down),
    );
  });
  const up = [...down];
  for (let i = levels.length - 2; i >= 0; i--)
    up[i] = cover(down[i], spread(up[i + 1], levels[i + 1], levels[i], TAPS.up));
  return { down, up, finish: cover(rect, spread(up[0], levels[0], full, 0)) };
};

/** What a rect's passes cost whatever its size, as px of the finish (measured in software). */
const PER_RECT = 60_000;

/**
 * The reaches of the changes in `rects`, each worked out by itself: a move's
 * two ends far apart leave the picture between them alone. Two that cost no
 * more together than apart are taken as one.
 */
export const reachesOf = (rects: Rect[], full: Size, levels: Size[]): Reach[] => {
  const cost = (r: Reach) => r.finish.w * r.finish.h + PER_RECT;
  const parts = rects.map((rect) => ({ rect, reach: reachOf(rect, full, levels) }));
  for (;;) {
    let best: { i: number; j: number; part: (typeof parts)[number] } | null = null;
    let saved = 0;
    for (let i = 0; i < parts.length; i++)
      for (let j = i + 1; j < parts.length; j++) {
        const rect = cover(parts[i].rect, parts[j].rect);
        const reach = reachOf(rect, full, levels);
        const saves = cost(parts[i].reach) + cost(parts[j].reach) - cost(reach);
        if (saves < saved) continue;
        saved = saves;
        best = { i, j, part: { rect, reach } };
      }
    if (!best) return parts.map((p) => p.reach);
    parts[best.i] = best.part;
    parts.splice(best.j, 1);
  }
};
