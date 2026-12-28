import React from 'react';
import { useLocation, useNavigate } from 'react-router';
import { prefersReducedMotion } from '../three/motion';
import type { IntroClock } from '../three/intro/clock';
import { INTRO_HUD_VAR, INTRO_SCENE_VAR } from '../three/intro/vars';
import { hudFade, introDone, introPlan, sceneFade } from '../three/intro/timeline';
import type { IntroVariant } from '../three/intro/timeline';
import { lazyChunk, reloadPage } from '../lib/cachedImport';
import { ChunkBoundary } from '../components/ChunkBoundary';
import type { ChunkFailure } from '../components/ChunkBoundary';
import type { Move } from '../engine';
import type { GameHistory } from '../game/history';
import type { Color } from '../types/messages';
import EndGameModal, { RematchBar } from './EndGameModal';
import type { RematchProps } from './EndGameModal';
import PromotionPicker from './PromotionPicker';
import TurnPill from './TurnPill';
import CapturedPieces from './CapturedPieces';
import MoveCard from './MoveCard';
import MoveHistory from './MoveHistory';
import { useReview } from './useReview';
import { useAnalysis } from './useAnalysis';
import { betterMove } from '../game/analysis';
import { notateCandidate } from '../game/notation';
import { moveFromMessage } from '../engine/protocol';
import MoveAnnouncer from './MoveAnnouncer';
import GameActions from './GameActions';
import { House } from './House';
import type { GameActionsProps } from './GameActions';
import { learnScreen } from './learn/learnChunk';
import type { LearnState } from './learn/learnBack';
import { loadPieceData } from '../three/pieces/pieceData';

// The 3D board (three.js, the scene, the entrance's director) is a chunk of
// its own, the one the lobby's canvas loads too, asked for as soon as this
// view loads: the HUD and the move record show without waiting for it, and
// stay should it fail to load
const gameCanvas = lazyChunk(() =>
  Promise.all([import('./GameCanvas'), loadPieceData()]).then(([m]) => m),
);
gameCanvas.preload();

/** The board's moves while it shows an earlier position (it takes none, should one come). */
const ignoreMove = () => {};

export interface GameViewProps {
  /** The replayed game (deriveHistory). */
  history: GameHistory;
  /** The seat this page holds; null until the server has said. */
  color: Color | null;
  /** Whether the opponent has a live connection; null until the server has said. */
  opponentOnline: boolean | null;
  /** The connection is being re-established: the pill and the captured pieces dim. */
  reconnecting: boolean;
  /** What the pill calls the opponent ("Opponent" by default; "Computer"). */
  opponentName?: string;
  /** The board takes no input (disconnected, a stale snapshot, a move awaiting its echo). */
  boardDisabled: boolean;
  /** Sends a move (a click on the board, the move box, the promotion dialog). */
  onMove: (move: Move) => void;
  /** A promotion waiting for the player's pick: one move per piece. */
  promotionChoices: Move[] | null;
  /** Sets (or, with null, clears) the promotion waiting for a pick. */
  onChoosePromotion: (choices: Move[] | null) => void;
  /** The result card is up. */
  showEndModal: boolean;
  /** Another tab holds the seat: `replacedNotice` is up and nothing else can be reached. */
  replaced: boolean;
  /** The "open in another tab" dialog, while `replaced`. */
  replacedNotice?: React.ReactNode;
  /** The "Reconnecting…" line under the pill (announced: it sits in a live region). */
  reconnectingBanner?: React.ReactNode;
  /** Alerts under the pill: the latest error, the frozen-record notice. */
  alerts?: React.ReactNode;
  /**
   * Resigning and draws (GameActions), shown while the game is on: the draw
   * offer since the last move, whether anything can be sent, and the sends;
   * against the computer, taking a move back too.
   */
  actions?: Omit<GameActionsProps, 'seat'>;
  /** The rematch, once the game is over (against a friend, offered and answered). */
  rematch?: RematchProps;
  /**
   * The entrance (three/intro/timeline.ts): `full` for a game that starts
   * while the page is open, `lobby` for one that starts as the lobby hands
   * over to it, `short` for a page that opens on a game already
   * under way, `none` for the finished scene at once. Read once, when the
   * view mounts. With prefers-reduced-motion any entrance is a short fade.
   */
  intro?: IntroVariant;
  /**
   * Holds the entrance at its first frame (the canvas drawn, nothing on it
   * yet but the dark) until set false: for a caller that covers the canvas
   * while it mounts and reveals it before the entrance plays.
   */
  introPaused?: boolean;
  /**
   * Called once, after the canvas has drawn its first frame (its shaders
   * compiled), or once the board has failed to load: nothing more is coming.
   */
  onFirstFrame?: () => void;
  /** Called once the entrance is over (at once without one): the board is in play. */
  onIntroDone?: () => void;
}

/**
 * The game in play: the 3D board and the HUD over it, the promotion dialog,
 * the result card and the notice of another tab taking the seat. Everything
 * it shows comes from GameScreen, which keeps the socket and the rules of
 * when the board takes input; this view adds only the game's entrance.
 *
 * The entrance (IntroDirector) plays on the canvas's clock: the camera
 * closes in (after the lobby, stands where it brought it) as the tower builds itself
 * level by level, the pieces form, and
 * the pill fades in last. The board takes no input until it is over; the
 * canvas's wrapper carries `data-intro` ("playing", then "done") for tests
 * and tools.
 */
const GameView: React.FC<GameViewProps> = ({
  history,
  color,
  opponentOnline,
  reconnecting,
  opponentName,
  boardDisabled,
  onMove,
  promotionChoices,
  onChoosePromotion,
  showEndModal,
  replaced,
  replacedNotice,
  reconnectingBanner,
  alerts,
  actions,
  rematch,
  intro = 'full',
  introPaused = false,
  onFirstFrame,
  onIntroDone,
}) => {
  const { board, moveRecords, currentTurn, gameOver } = history;

  // The entrance's plan and clock, fixed when the view mounts
  const [clock] = React.useState<IntroClock>(() => {
    const plan = introPlan(intro, prefersReducedMotion());
    return { plan, t: introDone(plan, 0) ? Infinity : 0 };
  });
  const [introPlaying, setIntroPlaying] = React.useState(() => !introDone(clock.plan, clock.t));
  const introDoneRef = React.useRef(onIntroDone);
  introDoneRef.current = onIntroDone;
  React.useEffect(() => {
    if (!introPlaying) introDoneRef.current?.();
  }, [introPlaying]);
  const screen = React.useRef<HTMLDivElement>(null);
  // The board's chunk failed to load (`failed`); each retry mounts a fresh try
  // (or the browser has no WebGL: then a retry cannot help)
  const [boardLoad, setBoardLoad] = React.useState({
    attempt: 0,
    failed: false,
    noWebGL: false,
  });
  const firstFrame = React.useRef(false);
  const reportFirstFrame = () => {
    if (firstFrame.current) return;
    firstFrame.current = true;
    onFirstFrame?.();
  };
  const boardFailed = (why: ChunkFailure) => {
    // A retry that fails too: where the browser holds on to a failed chunk
    // (Chromium does, for the page's life) and after a deploy has replaced
    // it, only a fresh page gets the board, and the game comes back with it
    // from the server's record
    if (why === 'chunk' && boardLoad.attempt > 0) return reloadPage();
    // No entrance without the board: the HUD shows at once, and a board that
    // loads on a retry shows the finished scene
    clock.t = Infinity;
    setIntroPlaying(false);
    setBoardLoad((b) => ({ ...b, failed: true, noWebGL: why === 'webgl' }));
    reportFirstFrame();
  };
  const retryBoard = () => {
    gameCanvas.retry();
    setBoardLoad((b) => ({ attempt: b.attempt + 1, failed: false, noWebGL: false }));
  };
  const GameCanvas = gameCanvas.Component;
  // Until the director takes over on the first frame: the entrance's start
  const introStyle = introPlaying
    ? ({
        [INTRO_SCENE_VAR]: sceneFade(clock.plan, 0),
        [INTRO_HUD_VAR]: hudFade(clock.plan, 0),
      } as React.CSSProperties)
    : undefined;

  const inCheck = !gameOver && board.inCheck(currentTurn);
  // The result card can be put away to study the final board (a new game
  // end, as on the mate preview's replay, brings it back)
  const [closedEnd, setClosedEnd] = React.useState<typeof gameOver>(null);
  const resultUp = showEndModal && !!gameOver && closedEnd !== gameOver;
  // The card put away: the screen is the review's, the board, the record and
  // the rematch alone. The pill, the pieces taken and the way to the tutorial
  // step aside (the pill and the pieces stay in the page, out of sight, for a
  // screen reader and the tests' hooks), and the steps take the pill's place
  // in a narrow window (index.css)
  const afterResult = !!gameOver && showEndModal && !resultUp;
  // While a dialog is up, everything behind it is out of reach: not
  // clickable (the backdrop covers it) and not focusable or readable either.
  const behindDialog = replaced || resultUp || (!!promotionChoices && !boardDisabled);
  // The position the board shows: the live one, or an earlier one the
  // player has stepped back to through the move history, which takes no
  // move. The pill, the announcer and their hooks follow the live game.
  const review = useReview(history);
  const shown = review.position;
  // The finished game's review, on asking: each move's mark in the list,
  // and where the move shown is marked, the better move on the board
  const analysis = useAnalysis(history);
  // The review is one thing: asked for with the result card's "Review", or
  // begun by a step through the finished game's record, it searches every
  // position as it goes (never on its own: it would cost a phone's battery)
  const { start: startAnalysis, state: analysisState } = analysis;
  const [reviewAsked, setReviewAsked] = React.useState(0);
  const startReview = React.useCallback(() => {
    setClosedEnd(gameOver);
    startAnalysis();
    setReviewAsked((n) => n + 1);
  }, [gameOver, startAnalysis]);
  const { show } = review;
  const showPly = React.useCallback(
    (ply: number) => {
      // (one stopped short goes on only with its "Retry")
      if (gameOver && analysisState === 'idle') startAnalysis();
      show(ply);
    },
    [gameOver, analysisState, startAnalysis, show],
  );
  const better = gameOver
    ? betterMove(analysis.grades, analysis.positions, shown.ply, analysis.rechecks)
    : null;
  const betterOnBoard = React.useMemo(
    () => (better ? moveFromMessage({ by: 'white', ...better }) : null),
    [better],
  );
  // How the record writes it: played from the position before the move shown
  const betterNotation = React.useMemo(() => {
    const last = shown.lastMove;
    if (!betterOnBoard || !last) return null;
    const before = shown.board.unapplyMove(last.move, last.capturedPiece);
    return before ? notateCandidate(before, betterOnBoard) : null;
  }, [betterOnBoard, shown.board, shown.lastMove]);
  return (
    // game-screen (index.css): no text selection, callout or double-tap
    // zoom on a touch screen, except in the move box and the move list
    <div
      ref={screen}
      className="game-screen"
      style={{
        position: 'relative',
        height: '100dvh',
        width: '100vw',
        overflow: 'hidden',
        fontFamily: 'var(--hud-font)',
        // The night the entrance fades the scene up from
        background: 'var(--page-bg)',
        ...introStyle,
      }}
    >
      <div
        inert={behindDialog}
        data-intro={introPlaying ? 'playing' : 'done'}
        style={{ position: 'absolute', inset: 0 }}
      >
        {/* The 3D board, from its own chunk: nothing shows there until it
            has loaded (the HUD over it does), nor if it fails to */}
        <ChunkBoundary key={boardLoad.attempt} canvas onFail={boardFailed}>
          <React.Suspense fallback={null}>
            <GameCanvas
              color={color}
              board={shown.board}
              currentTurn={shown.currentTurn}
              lastMove={shown.lastMove}
              betterMove={betterOnBoard}
              gameOver={review.reviewing ? null : gameOver}
              // Nothing can be picked up while the entrance plays, nor in
              // an earlier position
              disabled={boardDisabled || introPlaying || review.reviewing}
              // A move is played from the live position only
              onMove={review.reviewing ? ignoreMove : onMove}
              onChoosePromotion={onChoosePromotion}
              clock={clock}
              introPaused={introPaused}
              styleTarget={screen}
              onFirstFrame={reportFirstFrame}
              onIntroDone={() => setIntroPlaying(false)}
            />
          </React.Suspense>
        </ChunkBoundary>
        {/* The HUD over the canvas (index.css): the turn pill at the top
            centre with the status column under it, the move card at the
            bottom left. Only the controls
            take the pointer; the rest lets it through to the board. */}
        <div className="hud">
          <div className="hud-top">
            {color && (
              // The pill, and under it the pieces each side has taken (they
              // fade in last in the entrance: --intro-hud)
              <div className={afterResult ? 'hud-bar sr-only' : 'hud-bar'}>
                <TurnPill
                  seat={color}
                  turn={currentTurn}
                  inCheck={inCheck}
                  gameOver={gameOver}
                  opponentOnline={opponentOnline}
                  opponentName={opponentName}
                  stale={reconnecting}
                />
                <CapturedPieces seat={color} captured={shown.captured} board={shown.board} />
              </div>
            )}
            <div className="hud-status">
              {/* Always in the page, so its first change is announced */}
              <div role="status">{reconnectingBanner}</div>
              {alerts}
            </div>
          </div>
          <MoveCard
            board={board}
            color={color}
            canMove={!boardDisabled && !gameOver && color === currentTurn && !review.reviewing}
            yourTurn={!gameOver && color === currentTurn}
            reviewing={review.reviewing}
            onMove={onMove}
            shown={boardLoad.failed}
          />
          {/* After the move box, which stays the first Tab stop: the
              tutorial at the top right (not in the review), and once the
              game is over the way home across from it (in the review it
              stands with the rematch, below) */}
          {gameOver && !afterResult && <HomeLink />}
          {!afterResult && <HowToPlay />}
          {/* Under the way to the tutorial, one column at the right where
              the window has room beside the tower (index.css, .hud-side):
              resigning and draws while the game is on, then the move
              history once it is over */}
          <div className="hud-side">
            {color && !gameOver && actions && <GameActions seat={color} {...actions} />}
            <MoveHistory
              moves={moveRecords}
              applied={history.appliedMoveCount}
              notation={history.notation}
              shown={shown.ply}
              onShow={showPly}
              // Not behind a dialog, nor while the entrance plays
              enabled={!behindDialog && !introPlaying}
              ended={afterResult}
              // Out of sight while the game is on; in sight with the result
              hidden={!gameOver || !showEndModal}
              analysis={
                gameOver
                  ? {
                      state: analysis.state,
                      done: analysis.done,
                      total: analysis.total,
                      grades: analysis.grades,
                      counts: analysis.counts,
                      evaluations: analysis.evaluations,
                      best: better,
                      bestNotation: betterNotation,
                      onRetry: startAnalysis,
                    }
                  : undefined
              }
              reviewAsked={reviewAsked}
            />
          </div>
          {boardLoad.failed && (
            <div className="hud-center">
              <div role="alert" className="hud-notice hud-glass" data-testid="board-failed">
                {boardLoad.noWebGL ? (
                  // Nothing to retry: the move box still plays
                  'No 3D board: WebGL is off in this browser'
                ) : (
                  <>
                    Couldn't load the board
                    <button className="button-secondary button-small" onClick={retryBoard}>
                      <span className="caps">Retry</span>
                    </button>
                  </>
                )}
              </div>
            </div>
          )}
          {/* Said, not shown: each move as it lands, and the opponent's presence */}
          <MoveAnnouncer history={history} seat={color} />
          <div
            className="sr-only"
            role="status"
            data-testid="opponent-presence"
            data-online={opponentOnline === null ? undefined : String(opponentOnline)}
          >
            {opponentOnline === null
              ? ''
              : opponentOnline
                ? 'Your opponent is online.'
                : 'Your opponent is offline.'}
          </div>
        </div>
      </div>
      {promotionChoices && !boardDisabled && (
        <PromotionPicker
          choices={promotionChoices}
          color={color ?? 'white'}
          onPick={(move) => {
            onChoosePromotion(null);
            onMove(move);
          }}
          onCancel={() => onChoosePromotion(null)}
        />
      )}
      {/* Said, not shown: the rematch's offer and refusal. Most come with the
          result card up, so not within what that makes inert; and one region
          for the card and the review, there before it has anything to say, so
          each is said once. The card owns it (EndGameModal) */}
      {rematch && gameOver && (
        <div
          id="rematch-announcer"
          className="sr-only"
          role="status"
          data-testid="rematch-announcer"
          inert={replaced}
        >
          {rematch.state.standing
            ? 'Rematch offered.'
            : rematch.state.declined
              ? 'Rematch declined.'
              : ''}
        </div>
      )}
      {/* End Game Modal */}
      {gameOver && resultUp && (
        <div inert={replaced}>
          <EndGameModal
            result={gameOver.result}
            winner={gameOver.winner}
            seat={color ?? 'white'}
            rematch={rematch}
            onClose={() => setClosedEnd(gameOver)}
            onReview={startReview}
          />
        </div>
      )}
      {/* The review: the way home and the rematch, one row below the tower
          in a narrow window, else home at the top left (index.css, .hud-end) */}
      {afterResult && (
        <div className="hud-end" inert={replaced}>
          <HomeLink />
          {rematch && (
            <RematchBar
              rematch={rematch}
              onReview={analysisState === 'idle' ? startReview : undefined}
            />
          )}
        </div>
      )}
      {replacedNotice}
    </div>
  );
};

export default GameView;

/**
 * The way home from a game, once it is over (while it is on, the player
 * stays in it): at the top left, across from the way to the tutorial, or in
 * a narrow window's review beside the rematch (index.css, .hud-home,
 * .hud-end). A house and "Home" where the window has room, the house alone in
 * a circle where it has not. The game stays as it is: its address brings the
 * player back to their seat.
 */
function HomeLink() {
  const navigate = useNavigate();
  return (
    <button
      className="button-link hud-home"
      aria-label="Home"
      title="Home"
      onClick={() => navigate('/')}
    >
      <House />
      <span className="hud-home-word caps" aria-hidden>
        Home
      </span>
    </button>
  );
}

/**
 * The way to the tutorial from a game, at the top right, across from where
 * the pill's band leaves room (index.css, .hud-learn): its words where the
 * window has room, a "?" where it has not. The tutorial's way back (Home, and
 * its last Next) then leads to this game.
 */
function HowToPlay() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const state: LearnState = { back: pathname };
  return (
    <button
      className="button-link hud-learn"
      aria-label="How to play"
      title="How to play"
      onClick={() => navigate('/learn', { state })}
      // The tutorial's page is a chunk of its own: asked for on the way to the button
      onPointerEnter={learnScreen.preload}
      onFocus={learnScreen.preload}
    >
      <span className="hud-learn-word caps" aria-hidden>
        How to play
      </span>
      <span className="hud-learn-mark caps" aria-hidden>
        ?
      </span>
    </button>
  );
}
