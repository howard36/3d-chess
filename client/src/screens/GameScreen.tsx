import React from 'react';
import { Arrow } from './Arrow';
import { useLocation, useNavigate, useParams } from 'react-router';
import type { Move } from '../engine';
import { moveToMessage } from '../engine/protocol';
import { deriveHistory } from '../game/history';
import type { GameHistory, GameOver } from '../game/history';
import {
  selectDrawOffer,
  NO_REMATCH,
  selectEnding,
  selectRematch,
  selectTakebackRequest,
  withEnding,
} from '../game/ending';
import {
  hasSessionSince,
  refusedSince,
  selectOpponentOnline,
  selectSeat,
  selectStandingError,
  startedLive,
} from '../game/session';
import type { GameSocket } from '../hooks/useGameSocket';
import { getStoredRole, setStoredRole, clearStoredRole } from '../lib/playerRole';
import { getClientId } from '../lib/clientId';
import { gameLink } from '../lib/gameLink';
import { useResendOnReconnect } from '../hooks/useResendOnReconnect';
import { useTabSignal } from '../hooks/useTabSignal';
import { useEndCard } from './useEndCard';
import GameView from './GameView';
import { GAME_ID, selectInvitation } from '../game/invitation';
import { otherSide, sideName } from '../game/sides';
import type { Color, WebSocketMessage } from '../types/messages';
import { InvitationCard, InviteCard } from './lobby/LobbyCards';
import { Stone } from './TurnPill';
import { useLobbyView } from './lobby/lobbyContext';
import type { LobbyStage } from './lobby/lobbyContext';
import { DIFFICULTY_NAME } from '../ai/levels';
import type { Difficulty } from '../ai/levels';
import { autoFocusRef } from '../lib/focus';

interface GameScreenProps {
  gameSocket: GameSocket;
  /**
   * A game against the computer (gameSocket is then useComputerGame's): the
   * player's side and the computer's level. The game is under way from the
   * page's first render (there is no one to invite); `arriving`, the side
   * choice is still on the lobby's stage, and the computer's king takes its
   * seat there before the game's entrance (the arrival, as a friend's would).
   * `onTakeBack` takes back the player's last move (and the computer's reply);
   * `onRematch` starts the rematch, the colours swapped, at the same level.
   */
  computer?: {
    color: Color;
    difficulty: Difficulty;
    arriving?: boolean;
    onTakeBack?: () => void;
    onRematch?: () => void;
  };
  /** Where "No game here" leads: the side choice (/new) by default. */
  newGamePath?: string;
  /** Called once the game's entrance is over and the board is in play. */
  onPlaying?: () => void;
}

type Phase = 'waiting' | 'joined' | 'started';

/**
 * The router's state on the way into a rematch just accepted, with the seat
 * it is stored under (the stored role may have failed to be written).
 */
interface RematchArrival {
  rematch: true;
  color: Color;
}

/** The longest the lobby holds its arrival for the game's first frame. */
const FIRST_FRAME_WAIT_MS = 4000;

const GameScreen: React.FC<GameScreenProps> = ({
  gameSocket,
  computer,
  newGamePath = '/new',
  onPlaying,
}) => {
  const { gameId } = useParams<{ gameId: string }>();
  const navigate = useNavigate();
  // Where in the log this client sent join_game (players with a stored role
  // never do), so the join is judged by its own answer
  const [joinSentAt, setJoinSentAt] = React.useState<number | null>(null);
  const joinRequested = joinSentAt !== null;
  // Where this page's own story begins: what the log already holds when it
  // mounts (the side choice's messages, on the way from /new) was not asked
  // for here, and its refusals are not this page's to show
  const [pageStart] = React.useState(() => gameSocket.messages.length);
  // The place in the log of the error the user last dismissed
  const [dismissedAt, setDismissedAt] = React.useState(-1);
  // A request goes once until something comes back: the buttons stay live
  // until the server's echo, and a second tap within the round trip (a
  // phone's double tap) would only be refused, its error left standing
  const askedAt = React.useRef(new Map<WebSocketMessage['type'], number>());
  const ask = (message: WebSocketMessage) => {
    if (askedAt.current.get(message.type) === gameSocket.messages.length) return;
    askedAt.current.set(message.type, gameSocket.messages.length);
    if (message.type === 'request_takeback' || message.type === 'accept_takeback')
      setTakebackSent({ sessionId: gameSocket.sessionId, index: gameSocket.messages.length });
    gameSocket.send(message);
  };
  // Render mirror of the persisted role; localStorage is the source of truth
  const computerColor = computer?.color ?? null;
  const arrival = useLocation().state as RematchArrival | null;
  const roleOf = (id: string | undefined) =>
    computerColor ?? (id ? (getStoredRole(id) ?? arrival?.color ?? null) : null);
  const [storedRole, setStoredRoleState] = React.useState(() => roleOf(gameId));
  // The socket session a rejoin_game was last sent on, so each fresh socket
  // (page load or mid-game reconnect) rejoins at most once.
  const rejoinSessionRef = React.useRef(0);
  // Where in the log the last rejoin_game was sent, so a refusal is read as
  // that rejoin's only (null: none awaits judging)
  const rejoinSentAtRef = React.useRef<number | null>(null);
  // Whether the next rejoin may take the seat from another tab's live
  // connection. Arriving on the page, or clicking "Play here", is the player
  // choosing this tab; an automatic reconnect is not, and must not evict the
  // tab they moved to while this one was offline (the server answers
  // seat_in_use instead, and this tab offers "Play here").
  const takeoverRef = React.useRef(true);
  // Where in the log the last move was sent, and on which socket session.
  // Until the server answers (the move_made echo, or an error), the board
  // stays disabled so a quick second move can't be sent into a turn that is
  // no longer ours. A drop before the answer frees it: the session changes,
  // and the move was never delivered (useGameSocket drops queued moves).
  const [moveSent, setMoveSent] = React.useState<{ sessionId: number; index: number } | null>(null);
  // The same for the last take-back asked for or granted: its moves may be off
  // the server's board already, and the opponent may have played on from there
  const [takebackSent, setTakebackSent] = React.useState<typeof moveSent>(null);

  React.useEffect(() => {
    // Re-sync when the route's gameId changes (a different game's page)
    setStoredRoleState(roleOf(gameId));
    rejoinSessionRef.current = 0;
    rejoinSentAtRef.current = null;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read as the game changes
  }, [gameId, computerColor]);

  const { messages, sessionId, sessionStartIndex, status } = gameSocket;

  // --- All game state is derived from the message log ---
  const seat = React.useMemo(() => selectSeat(messages), [messages]);
  const { color } = seat;
  const opponentOnline = React.useMemo(
    () => selectOpponentOnline(messages, color),
    [messages, color],
  );
  // The page's refusal that still stands: a later answer (a move made, a seat
  // taken) ends it. seat_in_use is answered with the "open in another tab"
  // dialog, not the banner
  const standingError = React.useMemo(
    () => selectStandingError(messages, pageStart),
    [messages, pageStart],
  );
  // This socket holds a seat on the server: its create, join or rejoin was
  // answered. Until then the page shows the position from before the socket
  // opened, which may be moves behind the server's.
  const sessionReady = hasSessionSince(messages, sessionStartIndex);
  // (Only while connected: after "Play here" the old socket's refusal must not
  // keep the dialog up while the new one opens.)
  const seatInUse =
    status === 'connected' &&
    !sessionReady &&
    messages.slice(sessionStartIndex).some((m) => m.type === 'error' && m.code === 'seat_in_use');

  // The replayed game. deriveHistory hands back the previous object while the
  // move record is unchanged (it memoizes itself through `prev`), so a
  // presence or error message neither replays the game nor gives the 3D
  // board a new position (which would clear the player's selection).
  const historyRef = React.useRef<GameHistory | null>(null);
  const replayed = deriveHistory(messages, historyRef.current);
  historyRef.current = replayed;
  // A resignation or an agreed draw, folded into the replayed game (the same
  // objects while neither changes, ending.ts)
  const endingRef = React.useRef<GameOver | null>(null);
  const ending = selectEnding(messages, endingRef.current);
  endingRef.current = ending;
  const history = React.useMemo(() => withEnding(replayed, ending), [replayed, ending]);
  const { board, replayFailedAt, gameOver } = history;
  const drawOffer = selectDrawOffer(messages, history.moveRecords.length);
  const takebackRequest = selectTakebackRequest(messages, history.moveRecords.length);
  const rematch = selectRematch(messages);

  // The mate plays out (the king topples) before the result covers the
  // board, while the pulse runs on behind it — when the page had the game
  // under way as its end came (a move, a resignation, an agreed draw, or a
  // reconnect's snapshot holding one), not when a finished game is reopened.
  // Judged once, as each end comes, from what the page showed before it.
  const seenRef = React.useRef<{ started: boolean; gameOver: GameOver | null; live: boolean }>({
    started: false,
    gameOver: null,
    live: false,
  });
  const seen = seenRef.current;
  if (seen.started !== seat.started || seen.gameOver !== gameOver) {
    seenRef.current = {
      started: seat.started,
      gameOver,
      live: seen.started && !seen.gameOver,
    };
  }
  const endedLive = seenRef.current.live;
  const showEndModal = useEndCard(gameOver, endedLive);

  const awaitingMove =
    moveSent !== null &&
    moveSent.sessionId === sessionId &&
    !messages
      .slice(moveSent.index)
      .some((m) => m.type === 'move_made' || m.type === 'error' || m.type === 'game_state');
  // (An opponent's own request crossing this one is not its answer)
  const awaitingTakeback =
    takebackSent !== null &&
    takebackSent.sessionId === sessionId &&
    !messages
      .slice(takebackSent.index)
      .some(
        (m) =>
          (m.type === 'takeback_requested' && m.by === color) ||
          m.type === 'error' ||
          m.type === 'game_state',
      );

  // The board takes no input while disconnected (a frozen snapshot), until
  // the new connection's rejoin is answered (the snapshot may be stale, and a
  // move made against it could be recorded but unplayable), while a move
  // awaits its echo or a take-back its answer, or when the record is broken.
  // Nor once the game is over: after a resignation or an agreed draw the
  // pieces still have moves, which the server would refuse.
  const boardDisabled =
    status !== 'connected' ||
    !sessionReady ||
    replayFailedAt !== null ||
    awaitingMove ||
    awaitingTakeback ||
    gameOver !== null;
  // Set the moment a move is sent, cleared once it is no longer awaited (its
  // echo, a refusal or error, or a new connection)
  const moveInFlight = React.useRef(false);
  React.useLayoutEffect(() => {
    if (!awaitingMove) moveInFlight.current = false;
  }, [awaitingMove, moveSent]);

  // A pawn moved onto a promotion square: the legal moves for that square,
  // one per piece, until the player picks one. The choices belong to the
  // position they were made against, so they go away when it moves on or
  // when the board stops taking input (a drop would otherwise leave a live
  // dialog whose pick is silently discarded).
  const [promotionChoices, setPromotionChoices] = React.useState<Move[] | null>(null);
  React.useEffect(() => setPromotionChoices(null), [board, boardDisabled]);

  // Once this page has held the seat, a later rejoin is a reconnect, not the
  // player choosing this tab.
  React.useEffect(() => {
    if (sessionReady) takeoverRef.current = false;
  }, [sessionReady]);

  // Rejoin whenever a socket session opens without a server-side seat: on page
  // load with a stored role, and again after every mid-game reconnect (the
  // server forgets a socket the moment it drops). The creator arriving from
  // the side choice (/new) is the exception — their session already has
  // game_created.
  // Only on an open socket: a rejoin queued on a closed one would be flushed
  // on the next open and then sent again for that session.
  React.useEffect(() => {
    if (!gameId || !storedRole || sessionId === 0 || status !== 'connected') return;
    if (rejoinSessionRef.current === sessionId) return;
    if (hasSessionSince(messages, sessionStartIndex)) return;
    rejoinSessionRef.current = sessionId;
    // Already asked on this socket, by the page as it loaded (earlySocket.ts),
    // as the session opened
    if (gameSocket.sentThisSession?.((m) => m.type === 'rejoin_game' && m.gameId === gameId)) {
      rejoinSentAtRef.current = sessionStartIndex;
      return;
    }
    rejoinSentAtRef.current = messages.length;
    gameSocket.send({
      type: 'rejoin_game',
      gameId,
      color: storedRole,
      clientId: getClientId(),
      takeover: takeoverRef.current,
    });
    // takeoverRef stays set until a rejoin is answered (the effect above), so
    // a page whose first answer is lost to a drop still takes the seat.
  }, [gameId, storedRole, messages, sessionId, sessionStartIndex, status, gameSocket]);

  // Persist the assigned role the moment the server confirms it, so the
  // player can rejoin later (idempotent for a creator who already stored it).
  const assignedColor = seat.assigned;
  React.useEffect(() => {
    if (gameId && assignedColor) {
      setStoredRole(gameId, assignedColor);
      setStoredRoleState(assignedColor);
    }
  }, [gameId, assignedColor]);

  const shownError = standingError && standingError.index > dismissedAt ? standingError : null;

  // A failed join (bad game id, game full) returns the user to the join button
  React.useEffect(() => {
    if (
      joinSentAt !== null &&
      !seat.started &&
      refusedSince(messages, joinSentAt, ['invalid_game', 'game_full'])
    ) {
      setJoinSentAt(null);
    }
  }, [messages, seat.started, joinSentAt]);

  // A failed rejoin means the stored role is stale (the game expired or the
  // seat was never claimed): forget it and fall back to the join button. The
  // refusal is then spent: a seat the page takes after it is kept.
  React.useEffect(() => {
    const rejoinSentAt = rejoinSentAtRef.current;
    if (
      gameId &&
      storedRole &&
      rejoinSentAt !== null &&
      !seat.started &&
      !history.snapshot &&
      refusedSince(messages, rejoinSentAt, ['invalid_rejoin', 'invalid_game'])
    ) {
      rejoinSentAtRef.current = null;
      clearStoredRole(gameId);
      setStoredRoleState(null);
    }
  }, [messages, gameId, storedRole, seat.started, history.snapshot]);

  const phase: Phase = seat.started
    ? 'started'
    : joinRequested || seat.joined
      ? 'joined'
      : 'waiting';

  // Send move message on local move. While disconnected the board is a frozen
  // snapshot, so a move made against it is not sent (the Board is disabled
  // too — this is the backstop).
  const handleMove = (move: Move) => {
    if (!gameId || boardDisabled || moveInFlight.current) return;
    // Only send move to server; the board updates when move_made comes back.
    // Marked in flight at once: boardDisabled only follows on the next
    // render, and a second call before it must not send the move again.
    moveInFlight.current = true;
    // While the player's own request to take back a move stands, the opponent
    // may grant it before this move arrives, and it would be recorded on the
    // board taken back to: the ply lets the server refuse it. Only then, so
    // every other move is one that a server without the field still takes
    // (the page deploys some minutes before the server).
    const ply = takebackRequest.standing === color ? history.moveRecords.length : undefined;
    gameSocket.send({ ...moveToMessage(move), ply });
    setMoveSent({ sessionId, index: messages.length });
  };

  // A join whose answer is lost to a drop is sent again on the next
  // connection; the server recognises this tab's client id and hands back the
  // seat it already claimed for it.
  const requestJoin = useResendOnReconnect(
    gameSocket,
    !joinRequested || seat.joined || seat.started,
  );

  // A guest's invitation first asks which seats are taken (look_game), once
  // on each socket until answered, so it can say which side they will play,
  // or that the game is full or gone, before they accept.
  const lookSessionRef = React.useRef(0);
  // Answered by game_info, or by the one refusal a look can get (no such
  // game). Any other error (a stale role's refused rejoin, say) leaves the
  // question open: the invitation would wait on it forever.
  const looked = messages.some(
    (m) =>
      (m.type === 'game_info' && m.gameId === gameId) ||
      (m.type === 'error' && m.code === 'invalid_game'),
  );
  React.useEffect(() => {
    if (!gameId || !GAME_ID.test(gameId) || storedRole || joinRequested || looked) return;
    if (sessionId === 0 || status !== 'connected' || lookSessionRef.current === sessionId) return;
    lookSessionRef.current = sessionId;
    // (asked already as the page loaded: earlySocket.ts)
    if (gameSocket.sentThisSession?.((m) => m.type === 'look_game' && m.gameId === gameId)) return;
    gameSocket.send({ type: 'look_game', gameId });
  }, [gameId, storedRole, joinRequested, looked, sessionId, status, gameSocket]);

  // A rematch accepted: each player takes the other colour in the new game,
  // stored as a seat is, and opens it. Accepted while this page held the
  // game, both players go at once; one accepted before (the finished game
  // reopened) waits for "Join rematch".
  const joinRematch = React.useCallback(() => {
    if (!rematch.gameId || !color) return;
    const next = otherSide(color);
    setStoredRole(rematch.gameId, next);
    navigate(`/game/${rematch.gameId}`, {
      state: { rematch: true, color: next } satisfies RematchArrival,
    });
  }, [rematch.gameId, color, navigate]);
  React.useEffect(() => {
    if (rematch.live) joinRematch();
  }, [rematch.live, joinRematch]);
  // This page opened on a rematch just begun: its game starts now, with the whole entrance
  const rematchArrival = !!arrival?.rematch;

  const handlePlayHere = () => {
    takeoverRef.current = true;
    gameSocket.reconnect();
  };

  // The refusal that stands, until dismissed or overtaken by an answer: glass
  // with a thin red rule. A screen reader hears "Error:" first; the eye has
  // the rule.
  const errorBanner = shownError && (
    <div role="alert" className="hud-notice hud-glass" data-testid="error-banner">
      <span>
        <span className="sr-only">Error: </span>
        {shownError.error.message}
      </span>
      <button
        className="button-icon"
        onClick={() => setDismissedAt(shownError.index)}
        aria-label="Dismiss error"
      >
        <span aria-hidden>✕</span>
      </button>
    </div>
  );

  const reconnectingBanner = status === 'reconnecting' && (
    <div className="hud-line hud-glass">
      <span className="hud-dot" aria-hidden />
      <span className="caps">Reconnecting…</span>
    </div>
  );

  // The server closed this socket because a newer connection (another tab, a
  // refreshed window) took the seat. The hook deliberately does not retry —
  // that would evict the other tab, which would retry in turn, forever — so
  // this stays until the user picks a side. The same applies when this tab
  // reconnected after the seat had moved (seat_in_use). The board is already
  // disabled: the socket is closed or holds no seat.
  const replaced = status === 'replaced' || seatInUse;
  const replacedNotice = replaced && (
    <div className="hud-veil" style={{ zIndex: 1002 }}>
      <div
        className="hud-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="replaced-title"
        aria-describedby="replaced-body"
        style={{ padding: '22px 28px 20px' }}
      >
        <h2 id="replaced-title" style={{ fontSize: 20 }}>
          This game is open in another tab
        </h2>
        <p id="replaced-body">
          Your seat moved to the newer tab or window. Close this one, or take the game back here.
        </p>
        {/* A dialog takes focus, so Enter answers it without hunting for it */}
        <button ref={autoFocusRef} className="button-secondary" onClick={handlePlayHere}>
          <span className="caps">Play here</span>
        </button>
      </div>
    </div>
  );

  // Not dismissible: the game record itself is broken, and every reload will
  // hit the same move. Everything before it stays viewable.
  const replayErrorBanner = replayFailedAt !== null && (
    <div role="alert" className="hud-notice hud-glass" data-frozen="">
      Move {replayFailedAt + 1} of this game can't be replayed by this version of the app. The board
      stays at the position before it.
    </div>
  );

  // --- Before the game: the lobby (screens/lobby) ---------------------------------
  const invitation = selectInvitation(messages, gameId ?? '', joinRequested || seat.joined);
  // A guest: opened the invitation here (and may have accepted it); a host:
  // holds a seat it did not join here (it created the game)
  const guest = joinRequested || seat.joined || !storedRole;
  // The host, waiting: this page holds a seat and the game has not begun. A
  // page that has been hosting keeps its lobby through a dropped connection
  // (rather than tear it down and play its entrance again on the rejoin)
  const wasHost = React.useRef(false);
  const hosting = !guest && (sessionReady || wasHost.current);
  if (hosting) wasHost.current = true;
  const shareLink = gameLink(gameId ?? '');

  // The lobby hands over to the game when the game begins on this page: the
  // free seat fills (arrive), then the kings go up in light and the lobby
  // fades off the game's first frame (leave), whose entrance then plays.
  // A page that opens on a game already under way has no lobby to leave.
  const [handover, setHandover] = React.useState<'none' | 'arrive' | 'leave' | 'done'>('none');
  const [arrived, setArrived] = React.useState(false);
  // The lobby has begun to fade off the game: its entrance plays under it
  const [revealed, setRevealed] = React.useState(false);
  const [gameDrawn, setGameDrawn] = React.useState(false);
  const lobbyShown = React.useRef(!!computer?.arriving);
  if (phase === 'started' && lobbyShown.current && handover === 'none') setHandover('arrive');
  React.useEffect(() => {
    if (handover === 'arrive' && arrived && gameDrawn) setHandover('leave');
  }, [handover, arrived, gameDrawn]);
  // A safety net, not a beat: if the game's canvas never reports its first
  // frame (a lost WebGL context), the lobby leaves anyway rather than hold
  React.useEffect(() => {
    if (handover !== 'arrive' || !arrived || gameDrawn) return;
    const timer = window.setTimeout(() => setGameDrawn(true), FIRST_FRAME_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [handover, arrived, gameDrawn]);

  // The tab's title and icon: the player's move (as the turn pill has it),
  // or, for a host in another tab when the guest arrives, "Opponent joined"
  // (the arrival waits for them: the scene draws no frames in a hidden tab)
  useTabSignal({
    yourMove:
      phase === 'started' && !!color && !replaced && !gameOver && history.currentTurn === color,
    opponentJoined: handover === 'arrive' && wasHost.current,
  });

  let lobbyView: LobbyStage | null = null;
  if (phase === 'started') {
    if ((handover === 'arrive' || handover === 'leave') && color) {
      // (the computer, like a friend, takes the seat the player left)
      const host = wasHost.current || !!computer;
      lobbyView = {
        beat: handover,
        taken: { white: true, black: true },
        mine: color,
        hover: null,
        toss: null,
        seat: color,
        // The seat that has just filled: the guest's own, or the host's opponent's
        arriving: host ? otherSide(color) : color,
        caption: computer
          ? `Computer · ${DIFFICULTY_NAME[computer.difficulty]}`
          : host
            ? 'Opponent joined'
            : `You play ${sideName(color)}`,
        onArrived: () => setArrived(true),
        onReveal: () => setRevealed(true),
        onLeft: () => setHandover('done'),
      };
    }
  } else if (hosting && storedRole) {
    lobbyView = {
      beat: 'wait',
      taken: { [storedRole]: true, [otherSide(storedRole)]: false } as Record<Color, boolean>,
      mine: storedRole,
      card: true,
      hover: null,
      toss: null,
      seat: storedRole,
    };
  } else if (guest && (invitation.state === 'open' || invitation.state === 'joining')) {
    const host = otherSide(invitation.seat);
    const joining = invitation.state === 'joining';
    lobbyView = {
      beat: 'invited',
      // Accepting fills the guest's seat at once, before the server answers
      taken: { [host]: true, [invitation.seat]: joining } as Record<Color, boolean>,
      // Filled at once, on the glass; its light comes on with the host's
      // king's when the game starts
      mine: null,
      // Framed as the host's wait, with "Join game" under the kings; the
      // click eases the camera on as the game gets under way
      card: !joining,
      hover: null,
      toss: null,
      seat: invitation.seat,
    };
  } else if (guest) {
    lobbyView = {
      beat: 'invited',
      taken: { white: false, black: false },
      mine: null,
      card: true,
      hover: null,
      toss: null,
      seat: 'white',
    };
  }
  if (lobbyView && phase !== 'started') lobbyShown.current = true;
  useLobbyView(lobbyView);

  // Offers, answers and resignations go only on a socket back in the game (a queued one is dropped)
  const actionsDisabled = status !== 'connected' || !sessionReady || replaced;

  if (phase === 'started') {
    return (
      <GameView
        history={history}
        color={color}
        opponentOnline={opponentOnline}
        reconnecting={status === 'reconnecting'}
        opponentName={computer ? 'Computer' : undefined}
        boardDisabled={boardDisabled}
        onMove={handleMove}
        promotionChoices={promotionChoices}
        onChoosePromotion={setPromotionChoices}
        showEndModal={showEndModal}
        replaced={replaced}
        replacedNotice={replacedNotice}
        reconnectingBanner={reconnectingBanner}
        alerts={
          <>
            {errorBanner}
            {replayErrorBanner}
          </>
        }
        actions={{
          offer: drawOffer,
          disabled: actionsDisabled,
          onResign: () => ask({ type: 'resign' }),
          onOfferDraw: () => ask({ type: 'offer_draw' }),
          onAnswerDraw: (accept) => ask({ type: accept ? 'accept_draw' : 'decline_draw' }),
          // Once the player has a move to take back: against the computer at
          // once, against a friend by asking (once a move, like a draw)
          takeBack: computer
            ? computer.onTakeBack && {
                enabled: !boardDisabled && history.moveRecords.some((m) => m.by === color),
                onTakeBack: computer.onTakeBack,
              }
            : {
                enabled:
                  !boardDisabled &&
                  takebackRequest.canOffer &&
                  history.moveRecords.some((m) => m.by === color),
                onTakeBack: () => ask({ type: 'request_takeback' }),
                request: takebackRequest,
                onAnswer: (accept) =>
                  ask({ type: accept ? 'accept_takeback' : 'decline_takeback' }),
              },
        }}
        rematch={
          !color
            ? undefined
            : computer
              ? computer.onRematch && {
                  // Nothing to offer or answer: the computer always plays again
                  state: NO_REMATCH,
                  seat: color,
                  disabled: false,
                  onOffer: computer.onRematch,
                  onAnswer: () => {},
                  onJoin: () => {},
                }
              : {
                  state: rematch,
                  seat: color,
                  disabled: actionsDisabled,
                  onOffer: () => ask({ type: 'offer_rematch' }),
                  onAnswer: (accept) =>
                    ask({ type: accept ? 'accept_rematch' : 'decline_rematch' }),
                  onJoin: joinRematch,
                }
        }
        // The whole entrance for a game that started while this page was
        // open, a short one for a page that opened on a game under way
        intro={
          handover !== 'none'
            ? 'lobby'
            : startedLive(messages) || (rematchArrival && history.moveRecords.length === 0)
              ? 'full'
              : 'short'
        }
        // Held on its first frame while the lobby plays out over it
        introPaused={handover === 'arrive' || (handover === 'leave' && !revealed)}
        onFirstFrame={() => setGameDrawn(true)}
        onIntroDone={onPlaying}
      />
    );
  }

  const acceptInvitation = () => {
    if (!gameId || phase !== 'waiting') return;
    requestJoin({ type: 'join_game', gameId, clientId: getClientId() });
    setJoinSentAt(messages.length);
  };

  return (
    <>
      <div className="lobby-page" inert={replaced}>
        <header className="lobby-top">
          <button className="button-link" onClick={() => navigate('/')}>
            <Arrow to="left" />
            <span className="caps">Home</span>
          </button>
        </header>
        {/* The story's line: the side this page plays, or the invitation */}
        {hosting && storedRole && (
          // Continues the side choice's last heading, so it does not rise again
          <div className="lobby-heading" data-still="">
            <h1>You play {sideName(storedRole)}</h1>
            <p className="lobby-heading-wait">
              <span className="hud-dot" aria-hidden />
              <span className="caps">Waiting for your friend…</span>
            </p>
          </div>
        )}
        {guest && (invitation.state === 'open' || invitation.state === 'joining') && (
          <div className="lobby-heading">
            <h1 id="invitation-title">
              You're invited to play {/* The stone and its side's name kept together on one line */}
              <span className="lobby-nowrap">
                <Stone color={invitation.seat} />
                {sideName(invitation.seat)}
              </span>
            </h1>
          </div>
        )}
        {hosting && storedRole ? (
          <InviteCard link={shareLink} seat={storedRole} />
        ) : guest ? (
          <InvitationCard
            invitation={invitation}
            connection={status}
            onAccept={acceptInvitation}
            newGamePath={newGamePath}
          />
        ) : (
          // A stored seat, rejoining: a moment
          <p className="lobby-foot" role="status">
            Returning to your game…
          </p>
        )}
        <div className="lobby-status" role="status">
          {reconnectingBanner}
        </div>
        {shownError && !['invalid_game', 'game_full'].includes(shownError.error.code) && (
          <div className="lobby-errors">{errorBanner}</div>
        )}
      </div>
      {/* Beside the page, not in it: inert would take "Play here" out of reach too */}
      {replacedNotice}
    </>
  );
};

export default GameScreen;
