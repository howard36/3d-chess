/**
 * Draw order of the tower. The garden (Stage) draws first, below it all
 * (backdropCache.tsx's BACKDROP_END). Then, beneath the pieces (overlay.ts's
 * BENEATH), the boards from the farthest to the nearest, each covering most of
 * the ones behind it, so one checker reads at a time; and over them all each
 * piece's own square and the light under it (footing). Then the pieces, which
 * are opaque and stand whole in front of every board, wherever they are.
 * Everything after them is transparent, writes no depth, and is drawn in this
 * order, so:
 *
 * - the boards' edges cross the pieces behind them;
 * - markers and the last-move trace are drawn over every board, so a
 *   destination three levels down reads as clearly as one on top;
 * - labels come last.
 *
 * Pieces still hide the markers and traces behind them (depth test), which is
 * what places a marker in 3D.
 */
export const LAYER = {
  /** The nearest board; the ones behind it lie less than one below (sheetOrder). */
  plate: -20,
  footing: -10,
  plateEdge: 2,
  shadow: 3,
  marker: 4,
  trace: 5,
  label: 6,
} as const;

/**
 * Where what lies on the board at height `y` draws within a `layer` beneath the
 * pieces (the board itself, the squares shown through the ones before it): the
 * farther from the eye's height, the earlier.
 */
export const sheetOrder = (y: number, eye: number, layer: number = LAYER.plate) => {
  const d = Math.abs(y - eye);
  return layer - d / (1 + d);
};
