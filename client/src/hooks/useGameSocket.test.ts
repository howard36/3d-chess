// @vitest-environment jsdom
import WS from 'jest-websocket-mock';
import { renderHook, act, waitFor } from '@testing-library/react';
import { vi, describe, it, expect, beforeEach, afterEach, beforeAll, afterAll } from 'vitest';
import { SEAT_REPLACED_CLOSE_CODE, useGameSocket, WS_URL } from './useGameSocket';

// Silence console.error for expected errors (like closing sockets)
beforeAll(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterAll(() => {
  vi.mocked(console.error).mockRestore();
});

describe('useGameSocket', () => {
  let server: WS;

  beforeEach(() => {
    server = new WS(WS_URL);
  });

  afterEach(() => {
    WS.clean();
  });

  it('queues messages sent before the socket opens and flushes them on open', async () => {
    const { result } = renderHook(() => useGameSocket());

    // Send immediately, before the connection has opened
    act(() => {
      result.current.send({ type: 'create_game' });
    });

    await server.connected;
    await expect(server).toReceiveMessage(JSON.stringify({ type: 'create_game' }));
  });

  it('sends immediately once open and receives messages', async () => {
    const { result } = renderHook(() => useGameSocket());
    await server.connected;

    act(() => {
      result.current.send({ type: 'join_game', gameId: 'ABC123' });
    });
    await expect(server).toReceiveMessage(JSON.stringify({ type: 'join_game', gameId: 'ABC123' }));

    act(() => {
      server.send(JSON.stringify({ type: 'game_created', gameId: 'ABC123' }));
    });
    await waitFor(() => {
      expect(result.current.messages).toContainEqual({ type: 'game_created', gameId: 'ABC123' });
    });
  });

  it('keeps every message when several arrive in quick succession', async () => {
    const { result } = renderHook(() => useGameSocket());
    await server.connected;

    act(() => {
      server.send(JSON.stringify({ type: 'game_start', color: 'white' }));
      server.send(JSON.stringify({ type: 'move_made', by: 'white', from: 'Ba1', to: 'Ca1' }));
      server.send(JSON.stringify({ type: 'move_made', by: 'black', from: 'De5', to: 'Ce5' }));
    });

    await waitFor(() => {
      expect(result.current.messages).toEqual([
        { type: 'game_start', color: 'white' },
        { type: 'move_made', by: 'white', from: 'Ba1', to: 'Ca1' },
        { type: 'move_made', by: 'black', from: 'De5', to: 'Ce5' },
      ]);
    });
  });

  it('reconnects after an unexpected drop, bumps the session, and keeps the log', async () => {
    const { result } = renderHook(() => useGameSocket());
    await server.connected;
    act(() => {
      server.send(JSON.stringify({ type: 'game_start', color: 'white' }));
    });
    await waitFor(() => {
      expect(result.current.messages).toHaveLength(1);
    });
    expect(result.current.status).toBe('connected');
    const firstSession = result.current.sessionId;
    expect(firstSession).toBeGreaterThan(0);
    expect(result.current.sessionStartIndex).toBe(0);

    // The server drops the connection (network blip, Modal timeout, ...)
    act(() => {
      server.close();
    });
    await waitFor(() => {
      expect(result.current.status).toBe('reconnecting');
    });

    // The server comes back; the hook's retry loop finds it by itself
    server = new WS(WS_URL);
    await server.connected;
    await waitFor(
      () => {
        expect(result.current.status).toBe('connected');
      },
      { timeout: 3000 },
    );
    // New socket = new server-side session, starting after the retained log
    expect(result.current.sessionId).toBe(firstSession + 1);
    expect(result.current.sessionStartIndex).toBe(1);
    expect(result.current.messages).toHaveLength(1);

    // The network back or the page shown once the retry has connected: no
    // second socket beside the open one (no try is waiting any more)
    act(() => {
      window.dispatchEvent(new Event('online'));
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(result.current.sessionId).toBe(firstSession + 1);
    expect(result.current.status).toBe('connected');
  });

  it('a page shown while hidden tries nothing early', async () => {
    const { result } = renderHook(() => useGameSocket());
    await server.connected;
    act(() => {
      server.close();
    });
    await waitFor(() => expect(result.current.status).toBe('reconnecting'));
    server = new WS(WS_URL);
    const hidden = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    try {
      act(() => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
      // Still inside the backoff's first wait (500 ms)
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(result.current.status).toBe('reconnecting');
    } finally {
      hidden.mockRestore();
    }
  });

  it('tries again at once when the network comes back or the page is shown', async () => {
    const { result } = renderHook(() => useGameSocket());
    await server.connected;
    for (const back of [
      () => window.dispatchEvent(new Event('online')),
      () => document.dispatchEvent(new Event('visibilitychange')),
    ]) {
      act(() => {
        server.close();
      });
      await waitFor(() => {
        expect(result.current.status).toBe('reconnecting');
      });
      server = new WS(WS_URL);
      act(back);
      // Well inside the backoff's first wait (500 ms)
      await waitFor(() => expect(result.current.status).toBe('connected'), { timeout: 200 });
    }
  });

  it('flushes queued messages on reconnect but drops stale moves', async () => {
    const { result } = renderHook(() => useGameSocket());
    await server.connected;
    act(() => {
      server.close();
    });
    await waitFor(() => {
      expect(result.current.status).toBe('reconnecting');
    });

    // Sent while disconnected: the move must not survive into the next
    // session (the game may have moved on), the rejoin must.
    act(() => {
      result.current.send({ type: 'move', from: 'Bb1', to: 'Cb1' });
      result.current.send({ type: 'resign' });
      result.current.send({ type: 'offer_draw' });
      result.current.send({ type: 'rejoin_game', gameId: 'ABC123', color: 'white' });
    });

    server = new WS(WS_URL);
    await server.connected;
    await expect(server).toReceiveMessage(
      JSON.stringify({ type: 'rejoin_game', gameId: 'ABC123', color: 'white' }),
    );
    expect(server.messages).toEqual([
      JSON.stringify({ type: 'rejoin_game', gameId: 'ABC123', color: 'white' }),
    ]);
  });

  it('stays down after a seat_replaced close and only reconnects on request', async () => {
    const { result } = renderHook(() => useGameSocket());
    await server.connected;
    act(() => {
      server.send(JSON.stringify({ type: 'game_state', color: 'white', started: true, moves: [] }));
    });
    await waitFor(() => {
      expect(result.current.messages).toHaveLength(1);
    });
    const firstSession = result.current.sessionId;

    // Another tab rejoined as white; the server evicts this socket.
    act(() => {
      server.close({ code: SEAT_REPLACED_CLOSE_CODE, reason: 'seat_replaced', wasClean: true });
    });
    await waitFor(() => {
      expect(result.current.status).toBe('replaced');
    });

    // The server is reachable, but the hook must not retry by itself — a
    // retry would rejoin and evict the other tab, which would retry in turn.
    // Wait past the first backoff step (500ms) to prove nothing fires.
    server = new WS(WS_URL);
    // Nor when the network comes back
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    await new Promise((r) => setTimeout(r, 700));
    expect(result.current.status).toBe('replaced');
    expect(result.current.sessionId).toBe(firstSession);

    // The user takes the seat back: fresh socket, new session, log retained.
    act(() => {
      result.current.reconnect();
    });
    await server.connected;
    await waitFor(() => {
      expect(result.current.status).toBe('connected');
    });
    expect(result.current.sessionId).toBe(firstSession + 1);
    expect(result.current.sessionStartIndex).toBe(1);
    expect(result.current.messages).toHaveLength(1);
  });

  it('exposes stable send/reset/reconnect identities across renders', async () => {
    const { result, rerender } = renderHook(() => useGameSocket());
    await server.connected;
    const { send, reset, reconnect } = result.current;
    rerender();
    expect(result.current.send).toBe(send);
    expect(result.current.reset).toBe(reset);
    expect(result.current.reconnect).toBe(reconnect);
  });

  it('surfaces a malformed server frame as an error message instead of throwing', async () => {
    const { result } = renderHook(() => useGameSocket());
    await server.connected;
    act(() => {
      server.send('this is not JSON');
    });
    await waitFor(() => {
      expect(result.current.messages).toContainEqual({
        type: 'error',
        code: 'invalid_message',
        message: 'Received a malformed message from the server',
      });
    });
  });

  it('reset() drops the session messages and opens a fresh connection', async () => {
    const { result } = renderHook(() => useGameSocket());
    await server.connected;

    act(() => {
      server.send(JSON.stringify({ type: 'game_created', gameId: 'OLD001' }));
    });
    await waitFor(() => {
      expect(result.current.messages).toHaveLength(1);
    });

    act(() => {
      result.current.reset();
    });

    expect(result.current.messages).toEqual([]);
    // No session until the fresh socket opens, so a screen can't rejoin on
    // the one being torn down
    expect(result.current.sessionId).toBe(0);
    // A new connection is established and works
    await server.connected;
    await waitFor(() => expect(result.current.sessionId).toBeGreaterThan(1));
    act(() => {
      expect(result.current.send({ type: 'create_game' })).toBe(true);
    });
    await expect(server).toReceiveMessage(JSON.stringify({ type: 'create_game' }));
  });
});
