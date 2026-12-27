import { mixWithWhite } from './colors';
import { towerFrameRings } from './labelAnchors';
import { towerFrame, towerLayout } from '../layout';

// The scene: a light-art garden at night. The tower of five glass levels
// floats over an endless dark plain; far off, in a wide circle round it,
// colossal chess pieces stand drawn only in thin white neon tube, their
// light caught faintly in the glossy ground, under constellations of chess
// pieces. Porcelain and charcoal pieces stand on the glass. Everything the
// stage, levels, pieces, markers and effects share lives here; each
// module's header says what it draws.
//
// Value plan, darkest to brightest:
//   night (2–6%) < ground and its colossal board (a murmur of light, none of
//   it under the tower) < the neon sculptures (a dim white line with a soft
//   halo, never behind the tower) < the level veils (a frosted checker)
//   < the charcoal army (a black polished body, ~5–15%, a bright cool edge
//   round it, silver at its collar and crown)
//   < level hairlines and edges < the porcelain army (~80–92%, satin).
// Hue plan: the scene is white light on black; the five levels are the only
// colours, a spectral run from rose at the base to sky at the top. Every marker is white light
// carrying its level's colour, but for capture and check, which are red
// (kept clear of the rose), and the last move, mint.

export const PALETTE = {
  // The night, blue-black, a breath of mist at the horizon
  skyTop: '#03050c',
  skyHorizon: '#0f1626',
  skyBottom: '#030408',
  ground: '#030409',
  /** The neon of the sculptures and the colossal board: a cool white. */
  neon: '#e9efff',
  /** What the neon's faint light is tinted by, in the air round a tube and on the stone. */
  haze: '#bccaf2',
  /** The mist along the horizon. */
  mist: '#7388b4',

  // The armies (pieces.tsx)
  porcelain: '#f6eee0',
  porcelainBase: '#e4d8c4',
  /** Porcelain's metal (its collars, and the parts that name a piece): gold. */
  porcelainAccent: '#f4bf60',
  /** Charcoal: black marble, drawn by what its polish reflects. */
  jet: '#0f1219',
  jetBase: '#0a0c12',
  /** ...and what its image in the glass is drawn with (standing.tsx). */
  charcoal: '#262c39',
  /** Charcoal's metal, the same parts: a bright cool silver. */
  charcoalAccent: '#c6d2e6',
  /** The floor of the rook's well, each army's own value (from above it is most of a rook). */
  porcelainWell: '#d6d1c8',
  charcoalWell: '#14171f',
  /** The marbles' veins: a warm grey in the porcelain, a pale smoke in the charcoal. */
  porcelainVein: '#86705a',
  charcoalVein: '#8f9ab2',
  /** The charcoal army's rim, all round: dim and cool, so it never reads as white. */
  charcoalRim: '#8fa3c6',
  /** The moonlight down both armies' far edges. */
  moonRim: '#a5c0f0',
  /**
   * The held piece's light (selection.tsx): its column, motes, the circle
   * round its foot and the click's ring. A cool starlight white.
   */
  select: '#e6eeff',

  // Marks, one meaning each
  /** White light: the held piece's glow and cone, hover's halo. */
  light: '#f3f6ff',
  /**
   * Where a piece may go: a soft gold of its own, clear of every level
   * colour and of the white light, so a destination never reads as a level
   * ring (its level shows as the tint of its fill).
   */
  move: '#f8c970',
  /**
   * The last move's line, its glow and circles: a mint green, a hue of its own
   * well past the sky of level E, coloured enough to read as green on a thin line.
   */
  trace: '#8eecb0',
  /**
   * The better move a finished game's review shows where a marked move was
   * played: a warm amber, clear of the mint of the move played and the red of
   * a capture (a destination's gold never shows while the record is stepped
   * through: nothing can be picked up).
   */
  better: '#ffb547',
  /** A capture: a clear red. */
  capture: '#ff4a3d',
  /** Check: a deeper red, drawn in shapes of its own (plate, light). */
  check: '#ff3338',

  /** The coordinate labels' type. */
  ink: '#eef1f7',
} as const;

/** The sky's detail (skyDetail.tsx, heavens.tsx). */
export const SKY_DETAIL = {
  // The field's temperatures, all pale: blue-white, white, pale gold and a
  // rare pale orange (never red)
  starBlue: '#d2ddff',
  starWhite: '#f1f3fb',
  starGold: '#ffecd0',
  starOrange: '#ffd9b6',
  /** The Milky Way's glow and its dust of stars: a cool grey, a breath bluer than the mist. */
  milkyWay: '#8c9abb',
  /** The airglow over the horizon's haze: a breath of violet, quieter than the mist. */
  airglow: '#7a78b4',
} as const;

/** The colossal board's detail (sculptureGlow.tsx). */
export const BOARD_DETAIL = {
  /** The light each sculpture throws on the stone round its foot: the tubes' cool white, a breath greyer. */
  glow: '#e1e8fa',
} as const;

/** The court between the tower and the colossal board (court.tsx). */
export const COURT = {
  /** The horizon's mist as the polished slabs give it back: a cool grey-blue. */
  sheen: '#919cb3',
  /** The inlay's light and the stepping stones' kerbs: the garden's neon, a breath cooler. */
  inlay: '#dde5f6',
} as const;

/** The horizon and far ground, and its rare events (horizon.tsx). */
export const HORIZON = {
  /**
   * The far hills' own dark, near range and far (the far one paler, with the
   * air between), and the ruined arcade's (horizonRuins.ts).
   */
  hillNear: '#0b111d',
  hillFar: '#121a2b',
  ruin: '#0a0f1b',
  /** The moonlight along a ridge and on the ruins' faces turned to it. */
  moonlit: '#8fa9dc',
  /** The ruins' one lit window: a minute pale amber, the only warm light in the world. */
  window: '#ffd8a3',
  /** The far plain's mist banks. */
  mist: '#7d8aa6',
  /** The other tower's light in the mist: its five levels' colours together. */
  otherTower: '#8f86f0',
  /** Far lights at the hills' feet: most a cool starlight, a few warmer. */
  lightCool: '#dfe6ff',
  lightWarm: '#ffe6c4',
  /** The lighthouse's beam in the haze. */
  beam: '#e6ecff',
} as const;

/**
 * One colour per level, A (bottom) to E (top): rose, orchid, violet, blue
 * and sky, the red end at the base and the sky at the top, as every
 * gradient of them in the interface runs from sky to rose, top to bottom
 * and left to right. Equal steps of hue (355° to 230°), all one Okhsv
 * saturation (0.78) and value (0.93), so all five look equally vivid; the
 * blue and violet, strong only when dark, are held at lightness 0.62 so
 * they read on the night. No white or grey, and the rose sits well away
 * from the coral of a capture and the red of check. The level hairlines, the
 * ring at each piece's foot and the fill of every destination use it; the
 * edges and the level letters a little lighter (LEVEL_EDGE_COLORS). Worked out by `levelRamp` (colors.ts) with
 * LEVEL_RAMP, and written out here so nothing computes it at load;
 * palette.test.ts fails while the two differ.
 */
export const LEVEL_RAMP = {
  from: 355,
  to: 230,
  saturation: 0.78,
  value: 0.93,
  minLightness: 0.62,
};
export const LEVEL_COLORS = ['#ec539b', '#de5cec', '#8f61fc', '#4180f3', '#47bbec'];

/**
 * Each level's edge and letter: its colour mixed this far toward white in
 * OKLab (mixWithWhite, colors.ts), lightened a little and paled in
 * proportion, its hue held.
 */
const LEVEL_EDGE_LIFT = 0.09;
export const LEVEL_EDGE_COLORS = LEVEL_COLORS.map((c) => mixWithWhite(c, LEVEL_EDGE_LIFT));

// A compact tower: the Staunton set at 0.8 leaves the king clear air
// under the level above.
export const PIECE_SCALE = 0.8;
/**
 * The camera may sink below the horizon to look up past the tower into the
 * sky (its constellations), to 14° below level, where the garden's
 * sculptures still stand whole in the bottom of the frame; the stage's
 * CameraFloor keeps it above the ground however far out it is zoomed.
 */
const tower = towerLayout({ pieceHeight: 0.87 * PIECE_SCALE, minElevation: -14 });
/** The tower, framed with its labels as the grid draws them. */
export const layout = { ...tower, frameRings: towerFrameRings(tower) };
/**
 * Every canvas's vertical field of view, in degrees: the lobby comes to rest
 * on exactly the game's first frame (lobbyMotion's gameOpening).
 */
export const CAMERA_FOV = 36;
export const FRAME = towerFrame(layout);

/** The night's horizon as the polished glass gives it back toward grazing (plates.tsx): a cool grey-blue. */
export const GLASS_SHEEN = '#a4b4d6';

/** How far each level's glass reaches past its outer squares. */
export const MARGIN = 0.05;

/** The plain the tower floats over, well below level A. */
export const GROUND_Y = FRAME.levelY[0] - 3.4;

/** Knights turn this far off the rank line, to show their profile. */
export const KNIGHT_YAW = 0.5;

/**
 * The yaw of a knight of `color` on the board drawn for `orientation`: it
 * looks along the ranks, toward the opponent, turned a little (KNIGHT_YAW).
 */
export const knightFacing = (color: 'white' | 'black', orientation: 'white' | 'black') =>
  (color === orientation ? 1 : -1) * (Math.PI / 2 - KNIGHT_YAW);

/**
 * Radius of a piece's foot circle (piece units; ×PIECE_SCALE in the world,
 * 0.268): where the held piece's circle (PALETTE.select) lies, the click
 * ring starts (spreading to 1.62×, 0.43 in the world) and the check plate
 * and column are sized from. The level shows as a thin band of its colour
 * round the foot instead of a ring.
 */
export const RING_RADIUS = 0.335;

/**
 * The marks of play on the glass (markers.tsx): the radius of a move's circle
 * and of a capture's arcs. Each is also what takes the pointer and the click
 * for its square (Board.tsx, hover.ts), grown as the mark grows under the
 * pointer (MARK_HOVER_GROW), so a square's empty corners let them through to
 * a mark beneath.
 */
export const MARK_RADIUS = { quiet: 0.2, capture: RING_RADIUS * PIECE_SCALE + 0.035 };
/** How much a mark grows under the pointer. */
export const MARK_HOVER_GROW = 1.11;

/** The level (engine z) of the platform nearest a floor height. */
export const levelAt = (y: number) =>
  FRAME.levelY.reduce(
    (best, ly, z) => (Math.abs(ly - y) < Math.abs(FRAME.levelY[best] - y) ? z : best),
    0,
  );
