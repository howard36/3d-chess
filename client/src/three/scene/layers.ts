/**
 * Draw order of the tower. The garden (Stage) draws first, below it all
 * (backdropCache.tsx's BACKDROP_END). Then, beneath the pieces (overlay.ts's
 * BENEATH), the boards from the farthest to the nearest, each covering a share
 * of the ones behind it (look.ts), so the nearest checker leads. The light on
 * the square a piece stands on lies on its own board and is drawn with it
 * (lyingOrder), so the boards before that one cover it as they cover the board. Then the pieces, which
 * are opaque, each drawing over itself, faintly, the boards that stand before
 * it (veil.ts).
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
  plateEdge: 2,
  shadow: 3,
  marker: 4,
  trace: 5,
  label: 6,
} as const;

/**
 * Where the board at height `y` draws among the boards: the farther from the
 * eye's height, the earlier.
 */
export const sheetOrder = (y: number, eye: number) => {
  const d = Math.abs(y - eye);
  return LAYER.plate - d / (1 + d);
};

/** What lies on a board, from the bottom up. */
const LYING = { square: 1, hover: 2, check: 3, form: 4 } as const;

/**
 * Where light lying on the board at height `y` draws: straight after that
 * board, before any nearer one.
 */
export const lyingOrder = (what: keyof typeof LYING, y: number, eye: number) =>
  sheetOrder(y, eye) + LYING[what] * 1e-4;
