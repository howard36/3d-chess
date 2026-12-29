import { test, expect } from '@playwright/test';
import type { Browser, CDPSession, Page } from '@playwright/test';
import { waitForBoard } from './helpers/board';

// A finger's taps on a phone (src/three/tapIntent.ts): real touch input sent
// through the DevTools protocol to a 390 x 844 page, seated as White against
// a stand-in for the server that plays every move it is sent straight back.
// The last test throws thousands of simulated taps at the board, aimed at
// each thing the player can act on and scattered as a careful finger's are,
// and checks how often each does what it was meant to, through the app's own
// code: its ray's real hit, then the decision.

/** A middlegame (10 plies) in which White's queen on Cc4 has 36 moves and the knight on Cb2 14. */
const MIDGAME = [
  'Ac2-Cc4',
  'Ec4-Cc2',
  'Aa2-Ac4',
  'Ee4-Ce2',
  'Ab1-Cb2',
  'Eb5-Cb4',
  'Ad1-Cd2',
  'Ed5-Cc5',
  'Aa1-Aa3',
  'Ea4-Db3',
];

type Finger = [x: number, y: number];

/**
 * A phone seated as White at `moves`, its moves played back as they are sent.
 * `safari`: its clicks say a mouse made them, as Safari's say of a finger's
 * tap since 18.2 (WebKit bug 282988).
 */
async function phoneGame(browser: Browser, gameId: string, moves: string[], safari = false) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  const sent: string[] = [];
  const records = moves.map((m, i) => {
    const [from, to] = m.split('-');
    return { by: i % 2 === 0 ? 'white' : 'black', from, to };
  });
  await page.routeWebSocket(/\/ws$/, (ws) => {
    ws.onMessage((raw) => {
      const message = JSON.parse(String(raw));
      if (message.type === 'rejoin_game') {
        ws.send(
          JSON.stringify({ type: 'game_state', color: 'white', started: true, moves: records }),
        );
        ws.send(JSON.stringify({ type: 'presence', color: 'black', online: true }));
      } else if (message.type === 'move') {
        sent.push(`${message.from}-${message.to}`);
        const { from, to, promotion } = message;
        ws.send(JSON.stringify({ type: 'move_made', by: 'white', from, to, promotion }));
      }
    });
  });
  await page.addInitScript((id) => localStorage.setItem(`3dchess:role:${id}`, 'white'), gameId);
  if (safari) {
    await page.addInitScript(() => {
      const own = Object.getOwnPropertyDescriptor(PointerEvent.prototype, 'pointerType')!;
      Object.defineProperty(PointerEvent.prototype, 'pointerType', {
        get() {
          return this.type === 'click' ? 'mouse' : own.get!.call(this);
        },
      });
    });
  }
  await page.goto(`/game/${gameId}`);
  await waitForBoard(page);
  const cdp = await context.newCDPSession(page);
  return { context, page, cdp, sent };
}

const touch = (cdp: CDPSession, type: 'touchStart' | 'touchMove' | 'touchEnd', at?: Finger) =>
  cdp.send('Input.dispatchTouchEvent', {
    type,
    touchPoints: at ? [{ x: at[0], y: at[1], id: 1 }] : [],
  });
/** A finger's tap at `at`, rolling `drift` px to the right before it lifts. */
const tap = async (cdp: CDPSession, at: Finger, drift = 0) => {
  await touch(cdp, 'touchStart', at);
  if (drift) await touch(cdp, 'touchMove', [at[0] + drift, at[1]]);
  await touch(cdp, 'touchEnd');
};

interface Scene {
  /** White's pieces: the middle of each body on screen. */
  pieces: Record<string, Finger>;
  /** The held piece's destinations: the middle of each mark on screen. */
  marks: Record<string, Finger>;
}

/** Where White's pieces and the held piece's marks are on screen (CSS px of the page). */
const sceneOf = (page: Page): Promise<Scene> =>
  page.evaluate(() => {
    /* eslint-disable @typescript-eslint/no-explicit-any */
    const { camera, size, scene } = (window as any).__r3fState.get();
    scene.updateMatrixWorld(true);
    camera.updateMatrixWorld();
    const V = camera.position.constructor;
    const rect = (window as any).__r3fState.get().gl.domElement.getBoundingClientRect();
    const px = (w: any): [number, number] => {
      const p = w.clone().project(camera);
      return [rect.left + ((p.x + 1) / 2) * size.width, rect.top + ((1 - p.y) / 2) * size.height];
    };
    const cubes: any[] = [];
    const pieces: Record<string, [number, number]> = {};
    const marks: Record<string, [number, number]> = {};
    scene.traverse((o: any) => {
      if (o.userData.cube) cubes.push(o);
    });
    scene.traverse((o: any) => {
      if (!o.userData.piece || o.userData.piece.color !== 'white') return;
      const proxy = o.children.find((c: any) => c.userData.hitProxy);
      if (!proxy) return;
      const at = o.getWorldPosition(new V());
      const cube = cubes.find((c) => c.getWorldPosition(new V()).distanceTo(at) < 1e-3);
      proxy.geometry.computeBoundingBox();
      const top = proxy.geometry.boundingBox.max.y - 0.14;
      pieces[cube.userData.zxy] = px(new V(0, top * 0.45, 0).applyMatrix4(proxy.matrixWorld));
    });
    for (const c of cubes) {
      if (!c.userData.highlight) continue;
      const pos = c.geometry.getAttribute('position');
      const sum = new V();
      for (let i = 0; i < pos.count; i++) sum.add(new V().fromBufferAttribute(pos, i));
      marks[c.userData.zxy] = px(sum.divideScalar(pos.count).applyMatrix4(c.matrixWorld));
    }
    return { pieces, marks };
  });

/** Picks up the piece on `cell` with a finger and waits for its marks. */
async function pickUp(page: Page, cdp: CDPSession, cell: string): Promise<Scene> {
  await tap(cdp, (await sceneOf(page)).pieces[cell]);
  await expect.poll(async () => Object.keys((await sceneOf(page)).marks).length).toBeGreaterThan(0);
  return sceneOf(page);
}

/** What the board's own decision does with a tap at `at` (CSS px of the page), the piece on `held` held. */
const decisionAt = (page: Page, held: string, at: Finger): Promise<string | null> =>
  page.evaluate(
    async ({ held, at }) => {
      /* eslint-disable @typescript-eslint/no-explicit-any */
      const from = (path: string) => import(/* @vite-ignore */ path);
      const intent = await from('/src/three/tapIntent.ts');
      const touchIntent = await from('/src/three/useTouchIntent.ts');
      const { camera, scene, gl } = (window as any).__r3fState.get();
      const rect = gl.domElement.getBoundingClientRect();
      scene.updateMatrixWorld(true);
      const V = camera.position.constructor;
      const grid = scene.getObjectByName('board-grid');
      const cubes: any[] = [];
      grid.traverse((o: any) => o.userData.cube && cubes.push(o));
      const cellOf = (o: any) =>
        cubes.find(
          (c) => c.getWorldPosition(new V()).distanceTo(o.getWorldPosition(new V())) < 1e-3,
        )?.userData.zxy as string | undefined;
      const groups: any[] = [];
      grid.traverse((o: any) => o.userData.piece && groups.push(o));
      const destinations = new Set<string>(
        cubes.filter((c) => c.userData.highlight).map((c) => c.userData.zxy),
      );
      const own = groups.filter((g) => g.userData.piece.color === 'white').map(cellOf);
      const actionable = { pieces: new Set(own), destinations, held };
      const [w, h] = [rect.width, rect.height];
      const p = [at[0] - rect.left, at[1] - rect.top];
      const targets = touchIntent.measureTapTargets(grid, camera, w, h, actionable, cellOf);
      const direct = touchIntent.directHit(grid, camera, p, w, h, destinations, cellOf);
      const hit = direct && targets.some((t: any) => t.id === direct.cell) ? direct.cell : null;
      const decision = intent.decideTap(p, targets, { holding: true, direct: hit });
      return decision.act === 'take' ? (decision.id as string) : null;
    },
    { held, at },
  );

test('a tap on a mark beside another plays it at once', async ({ browser }) => {
  const { context, page, cdp, sent } = await phoneGame(browser, 'TAPMARK', MIDGAME);
  const { marks } = await pickUp(page, cdp, 'Cc4');
  // The two marks closest on screen; a tap on the first's middle
  const cells = Object.keys(marks);
  let pair: [string, string] = [cells[0], cells[1]];
  const apart = (a: string, b: string) =>
    Math.hypot(marks[a][0] - marks[b][0], marks[a][1] - marks[b][1]);
  for (const a of cells)
    for (const b of cells) if (a !== b && apart(a, b) < apart(...pair)) pair = [a, b];
  const at = marks[pair[0]];
  // (once the queen has finished rising)
  let meant = await decisionAt(page, 'Cc4', at);
  await expect
    .poll(async () => {
      const was = meant;
      meant = await decisionAt(page, 'Cc4', at);
      return meant === was;
    })
    .toBe(true);
  expect(meant).toBe(pair[0]);
  await tap(cdp, at);
  await expect.poll(() => sent).toEqual([`Cc4-${pair[0]}`]);
  await context.close();
});

test('a finger promotes a pawn: the tap that asks for the piece leaves the dialog up', async ({
  browser,
}) => {
  // White's pawn one capture from a promotion (promotion.spec.ts)
  const approach = ['Ba2-Ca2', 'De5-Ce5', 'Ca2-Ca3', 'Ce5-Be5', 'Ca3-Da4', 'Be5-Ae5'];
  const { context, page, cdp } = await phoneGame(browser, 'TAPPROMOTE', approach);
  const { marks } = await pickUp(page, cdp, 'Da4');
  await tap(cdp, marks.Ea5);
  // The browser's click for that tap has landed on the dialog by the next one
  const dialog = page.getByRole('dialog', { name: 'Promote to' });
  await dialog.getByRole('button', { name: 'Unicorn' }).tap({ timeout: 15_000 });
  await expect(page.getByTestId('move-announcer')).toHaveAttribute('data-last-move', 'Da4-Ea5=U');
  await context.close();
});

test("a finger's near miss picks up the piece it was meant for, in Safari too, rolling as it lifts", async ({
  browser,
}) => {
  const { context, page, cdp } = await phoneGame(browser, 'TAPSAFARI', MIDGAME, true);
  const { pieces } = await sceneOf(page);
  // Beside the knight, clear of its body, and rolling 8 px as it lifts
  const knight = pieces.Cb2;
  await tap(cdp, [knight[0] - 14, knight[1] + 6], 8);
  await expect.poll(async () => Object.keys((await sceneOf(page)).marks).length).toBe(14);
  await context.close();
});

test('a tap is heard after a pinch whose first finger was never reported up', async ({
  browser,
}) => {
  const { context, page, cdp } = await phoneGame(browser, 'TAPLOST', MIDGAME);
  // The first finger's lift, swallowed before any of the page's listeners
  // (as touchCamera.spec.ts loses it, for the camera)
  await page.evaluate(() => {
    let lost: number | null = null;
    window.addEventListener('pointerdown', (e) => void (lost ??= e.pointerId), true);
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
      window.addEventListener(
        type,
        (e) => {
          if (e.pointerId === lost) e.stopImmediatePropagation();
        },
        true,
      );
    }
  });
  // The second finger lands on the knight: no tap, which would pick it up
  // (and the tap below put it down again)
  const [x, y] = (await sceneOf(page)).pieces.Cb2;
  const first = { x: 20, y, id: 1 };
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [first] });
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [first, { x, y, id: 2 }],
  });
  await touch(cdp, 'touchEnd');
  await tap(cdp, [x, y]);
  await expect.poll(async () => Object.keys((await sceneOf(page)).marks).length).toBe(14);
  await context.close();
});

// --- The sweep -------------------------------------------------------------------

/** How a careful finger's taps scatter round where it aims (CSS px, each axis): about 1.7 mm. */
const SPREAD = 10;

interface Tally {
  taps: number;
  right: number;
  wrongMove: number;
  wrongPiece: number;
  nothing: number;
}

/**
 * Taps scattered round each target the player can act on (a piece's body, a
 * mark's middle), each through the board's real ray and then the app's own
 * decision, tallied by what the player meant: a move (a piece held), or
 * picking a piece up.
 */
const sweep = (page: Page, held: string | null, perTarget: number, meaning = 'move') =>
  page.evaluate(
    async ({ held, perTarget, spread, meaning }) => {
      /* eslint-disable @typescript-eslint/no-explicit-any */
      // The app's own modules, from Vite (a path the type check leaves alone)
      const from = (path: string) => import(/* @vite-ignore */ path);
      const intent = await from('/src/three/tapIntent.ts');
      const touchIntent = await from('/src/three/useTouchIntent.ts');
      const { camera, scene } = (window as any).__r3fState.get();
      const canvas = (window as any).__r3fState.get().gl.domElement as HTMLCanvasElement;
      const { width, height } = canvas.getBoundingClientRect();
      scene.updateMatrixWorld(true);
      const V = camera.position.constructor;
      const grid = scene.getObjectByName('board-grid');
      const cubes: any[] = [];
      grid.traverse((o: any) => o.userData.cube && cubes.push(o));
      const cellOf = (o: any) =>
        cubes.find(
          (c) => c.getWorldPosition(new V()).distanceTo(o.getWorldPosition(new V())) < 1e-3,
        )?.userData.zxy as string | undefined;
      const groups: any[] = [];
      grid.traverse((o: any) => o.userData.piece && groups.push(o));
      const destinations = new Set<string>(
        cubes.filter((c) => c.userData.highlight).map((c) => c.userData.zxy),
      );
      const own = groups.filter((g) => g.userData.piece.color === 'white').map(cellOf);
      const actionable = { pieces: new Set(own), destinations, held };
      const targets = touchIntent.measureTapTargets(
        grid,
        camera,
        width,
        height,
        actionable,
        cellOf,
      );
      // What a tap's ray hits first, as the board hears it
      const directHit = (at: [number, number]) =>
        touchIntent.directHit(grid, camera, at, width, height, destinations, cellOf);
      let seed = 7;
      const rand = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
      const normal = () =>
        Math.sqrt(-2 * Math.log(rand() || 1e-9)) * Math.cos(2 * Math.PI * rand());
      const tally = { taps: 0, right: 0, wrongMove: 0, wrongPiece: 0, nothing: 0 };
      const kindOf = new Map(targets.map((t: any) => [t.id, t.kind]));
      const aimOf = (t: any): [number, number] => {
        if (t.kind === 'piece') {
          // A piece's body: the middle of its proxy without the headroom for a lift
          const g = groups.find((o) => cellOf(o) === t.id);
          const proxy = g.children.find((c: any) => c.userData.hitProxy);
          proxy.geometry.computeBoundingBox();
          const top = proxy.geometry.boundingBox.max.y - 0.14;
          const p = new V(0, top * 0.45, 0).applyMatrix4(proxy.matrixWorld).project(camera);
          return [((p.x + 1) / 2) * width, ((1 - p.y) / 2) * height];
        }
        return t.centre;
      };
      const meant = targets.filter((t: any) =>
        !held
          ? true
          : meaning === 'move'
            ? t.kind === 'destination'
            : t.kind === 'piece' && t.id !== held,
      );
      for (const t of meant) {
        const aim = aimOf(t);
        for (let i = 0; i < perTarget; i++) {
          const at: [number, number] = [aim[0] + normal() * spread, aim[1] + normal() * spread];
          const direct = directHit(at);
          const hit = direct && kindOf.has(direct.cell) ? direct.cell : null;
          const decision = intent.decideTap(at, targets, { holding: !!held, direct: hit });
          const got: string | null = decision.act === 'take' ? decision.id : null;
          tally.taps++;
          if (got === t.id) tally.right++;
          else if (got === null) tally.nothing++;
          else if (kindOf.get(got) === 'destination') tally.wrongMove++;
          else tally.wrongPiece++;
        }
      }
      return tally;
    },
    { held, perTarget, spread: SPREAD, meaning },
  );

const pct = (n: number, of: number) => `${((100 * n) / of).toFixed(1)}%`;

test("a finger's taps do what they were meant to: a sweep of the board", async ({
  browser,
}, testInfo) => {
  test.setTimeout(240_000);
  const opening = await phoneGame(browser, 'TAPOPEN', []);
  const middle = await phoneGame(browser, 'TAPMID', MIDGAME);
  const rows: [string, Tally][] = [];
  rows.push(['opening, nothing held: pick up', await sweep(opening.page, null, 120)]);
  rows.push(['middlegame, nothing held: pick up', await sweep(middle.page, null, 120)]);
  await pickUp(opening.page, opening.cdp, 'Ab1');
  rows.push(['opening, knight held: move', await sweep(opening.page, 'Ab1', 120)]);
  await pickUp(middle.page, middle.cdp, 'Cc4');
  rows.push(['middlegame, queen held (36 moves): move', await sweep(middle.page, 'Cc4', 60)]);
  await tap(middle.cdp, (await sceneOf(middle.page)).pieces.Cc4);
  await pickUp(middle.page, middle.cdp, 'Cb2');
  rows.push(['middlegame, knight held (14 moves): move', await sweep(middle.page, 'Cb2', 120)]);
  rows.push([
    'middlegame, knight held: pick up another piece',
    await sweep(middle.page, 'Cb2', 120, 'piece'),
  ]);

  const header = '| Meant | Taps | Right | Wrong move | Wrong piece | Nothing |';
  const table = [header, '|---|---|---|---|---|---|']
    .concat(
      rows.map(
        ([name, t]) =>
          `| ${name} | ${t.taps} | ${pct(t.right, t.taps)} | ${pct(t.wrongMove, t.taps)} | ${pct(t.wrongPiece, t.taps)} | ${pct(t.nothing, t.taps)} |`,
      ),
    )
    .join('\n');
  console.log(`\nTaps scattered ${SPREAD} px round their aim, phone 390 x 844:\n${table}\n`);
  await testInfo.attach('tap-sweep.md', { body: table, contentType: 'text/markdown' });

  // Floors a change must not fall below, a few points under today's: a
  // wrong move is the mistake no tap undoes, and the queen's 36 moves, packed
  // close on screen, are where a finger's spread costs most
  const floors: Record<string, { right: number; wrongMove: number }> = {
    'opening, nothing held: pick up': { right: 0.75, wrongMove: 0 },
    'middlegame, nothing held: pick up': { right: 0.75, wrongMove: 0 },
    'opening, knight held: move': { right: 0.76, wrongMove: 0.07 },
    'middlegame, queen held (36 moves): move': { right: 0.58, wrongMove: 0.35 },
    'middlegame, knight held (14 moves): move': { right: 0.8, wrongMove: 0.08 },
    'middlegame, knight held: pick up another piece': { right: 0.68, wrongMove: 0.1 },
  };
  for (const [name, t] of rows) {
    expect(t.right / t.taps, `${name}: right`).toBeGreaterThan(floors[name].right);
    expect(t.wrongMove / t.taps, `${name}: wrong moves`).toBeLessThanOrEqual(
      floors[name].wrongMove,
    );
    expect(t.nothing / t.taps, `${name}: nothing`).toBeLessThan(0.02);
  }
  await opening.context.close();
  await middle.context.close();
});
