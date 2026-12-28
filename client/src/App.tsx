import { Routes, Route, useLocation, useMatch, useParams } from 'react-router';
import StartScreen from './screens/StartScreen';
import { gameScreen } from './screens/gameScreenChunk';
import LobbyLayout from './screens/lobby/LobbyLayout';
import ChooseSide from './screens/lobby/ChooseSide';
import { computerGame } from './screens/computerGameChunk';
import { ChunkBoundary } from './components/ChunkBoundary';
import { reloadPage } from './lib/cachedImport';
// The tutorial is a chunk of its own
import LearnRoute from './screens/learn/LearnRoute';
import NotFound from './screens/NotFound';
import { useGameSocket } from './hooks/useGameSocket';
import type { GameSocket } from './hooks/useGameSocket';
import { SERVERLESS_PATH } from './lib/earlySocket';
import React from 'react';

// One GameScreen per game: moving between two game pages (browser history can
// jump straight from one to another) mounts a fresh screen, so nothing the
// previous game's screen held (a join in flight, dismissed errors, a move
// awaiting its echo) carries over. It is not mounted until the socket session
// belongs to this game: for one render after a jump the log still holds the
// previous game's messages, and a screen reading them would take that game's
// seat for this one's (and store it).
function GameRoute({
  gameSocket,
  readyGameId,
}: {
  gameSocket: GameSocket;
  readyGameId: string | null;
}) {
  const { gameId } = useParams<{ gameId: string }>();
  if (gameId !== readyGameId) return null;
  const Screen = gameScreen.Component;
  return (
    <ChunkFailed key={gameId}>
      <Screen gameSocket={gameSocket} />
    </ChunkFailed>
  );
}

// A page from a chunk of its own; should that fail to load, the lobby's page
// says so with a way to try again
function ChunkFailed({ children }: { children: React.ReactNode }) {
  const [failed, setFailed] = React.useState(false);
  if (failed) {
    return (
      <div className="lobby-page">
        <p className="lobby-foot" role="alert">
          Couldn't load the game{' '}
          <button className="button-secondary button-small" onClick={reloadPage}>
            <span className="caps">Retry</span>
          </button>
        </p>
      </div>
    );
  }
  return (
    <ChunkBoundary onFail={() => setFailed(true)}>
      <React.Suspense fallback={null}>{children}</React.Suspense>
    </ChunkBoundary>
  );
}

// A game against the computer (/computer/:gameId), from its own chunk
function ComputerGameRoute() {
  const Screen = computerGame.Component;
  return (
    <ChunkFailed>
      <Screen />
    </ChunkFailed>
  );
}

function App() {
  const location = useLocation();
  // No socket where the server is never used (it opens on the way to /new)
  const gameSocket = useGameSocket(!SERVERLESS_PATH.test(location.pathname));
  const { reset } = gameSocket;
  // Decoded as the route's own param is, for GameRoute to compare the two: an
  // address may hold characters the browser encodes (a quote mark pasted with a link)
  const gameId = useMatch('/game/:gameId')?.params.gameId ?? null;
  const previousGameId = React.useRef(gameId);
  // The game the socket session now belongs to (see GameRoute)
  const [readyGameId, setReadyGameId] = React.useState(gameId);

  // A layout effect, so the reset lands before the new page first paints: the
  // new screen never shows the previous game's board under its address.
  React.useLayoutEffect(() => {
    const previous = previousGameId.current;
    previousGameId.current = gameId;
    // Leaving a game ends its socket session: navigating back to the start
    // screen, or from one game's page straight to another's. A fresh session
    // keeps the previous game's messages and server-side seat from leaking
    // into the next page, which then rejoins or creates as a new page would.
    // (Arriving at a game from the side choice keeps the session: it holds
    // the creator's game_created.) `reset` is stable and a no-op unless the
    // session saw traffic, so this runs exactly once per navigation.
    if (location.pathname === '/' || (previous !== null && gameId !== previous)) {
      reset();
    }
    setReadyGameId(gameId);
  }, [location.pathname, gameId, reset]);

  return (
    <Routes>
      <Route path="/" element={<StartScreen />} />
      <Route path="/learn/:lesson?" element={<LearnRoute />} />
      {/* The lobby's stage stays up from choosing a side to the game's
          first frame, across the move from /new to the game's page. The two
          side choices are keyed apart: browser history can jump straight from
          one to the other too, and a side picked in one is not the other's */}
      <Route element={<LobbyLayout />}>
        <Route path="/new" element={<ChooseSide key="friend" gameSocket={gameSocket} />} />
        <Route
          path="/game/:gameId"
          element={<GameRoute gameSocket={gameSocket} readyGameId={readyGameId} />}
        />
        {/* Against the computer: no server, the game kept in the browser */}
        <Route
          path="/computer"
          element={<ChooseSide key="computer" gameSocket={gameSocket} computer />}
        />
        <Route path="/computer/:gameId" element={<ComputerGameRoute />} />
      </Route>
      {/* Any other address, /game/ with no game among them */}
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}

export default App;
