import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import ReactThreeTestRenderer from '@react-three/test-renderer';
import type { BufferGeometry, Material, Mesh, Object3D, ShaderMaterial, Texture } from 'three';
import { Board as EngineBoard } from '../../engine';
import { PieceType } from '../../engine/pieces';
import Board from '../Board';
import { noRaycast } from '../noRaycast';
import { LobbyScene } from '../lobby/LobbyScene';
import { introPlan } from '../intro/timeline';
import { IntroContext } from '../intro/clock';
import { CaptureFx, Celebration } from './fx';
import { Capture, Check, Quiet } from './markers';
import { PieceBody } from './pieces';
import { SmartLabels } from './smartLabels';
import { layout } from './palette';

// three.js's renderer listens for the 'dispose' of each geometry it draws,
// each material it compiles (an invisible mesh's too) and each texture, and
// its listener holds the renderer, with its canvas and WebGL context. What
// one canvas after another draws with is made once for the page and never
// disposed, so it must take no such listener (`shared`): with one, every
// canvas the player has left stays in memory until the page is reloaded.

type Resource = BufferGeometry | Material | Texture;

/** Everything three.js's renderer listens to in a scene, by name. */
const drawnWith = (scene: Object3D) => {
  const drawn = new Map<Resource, string>();
  const seen = (o: Object3D | null): boolean => !o || (o.visible && seen(o.parent));
  scene.traverse((o) => {
    const { geometry, material } = o as Mesh;
    if (!material) return;
    // (a decoration may show only later, a click's target never does)
    if (seen(o) || o.raycast === noRaycast) drawn.set(geometry, `${o.type}'s ${geometry.type}`);
    for (const m of [material].flat() as (Material & { map?: Texture | null })[]) {
      drawn.set(m, `${o.type}'s ${m.type}`);
      if (m.map) drawn.set(m.map, `${o.type}'s texture`);
      for (const [name, u] of Object.entries((m as ShaderMaterial).uniforms ?? {}))
        if (u.value?.isTexture) drawn.set(u.value, `${o.type}'s ${name}`);
    }
  });
  return drawn;
};

beforeEach(() => {
  // jsdom draws nothing on a 2D canvas (the labels' letters, the motes' dot)
  const context = new Proxy(
    {},
    { get: () => () => ({ addColorStop: () => {} }), set: () => true },
  ) as CanvasRenderingContext2D;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never);
});
afterEach(() => vi.restoreAllMocks());

const at = { floor: [0, layout.floorY, 0] as [number, number, number] };
const piece = { color: 'white', hovered: false, inCheck: false, level: 0 } as const;
const PARTS: Record<string, ReactElement> = {
  'the board, a piece picked up': (
    <Board
      board={EngineBoard.setupStartingPosition()}
      currentTurn="white"
      playerColor="white"
      labels={false}
      showMovesOf={{ x: 0, y: 1, z: 1 }}
    />
  ),
  'a piece forming, held': (
    <IntroContext.Provider value={{ plan: introPlan('full'), t: 0 }}>
      <PieceBody {...piece} type={PieceType.Knight} selected />
    </IntroContext.Provider>
  ),
  'every piece': (
    <>
      {Object.values(PieceType).map((type) => (
        <PieceBody key={type} {...piece} type={type} selected={false} />
      ))}
    </>
  ),
  'the marks': (
    <>
      <Quiet {...at} />
      <Capture {...at} />
      <Check {...at} />
    </>
  ),
  'a capture': (
    <CaptureFx
      {...at}
      victim={{ type: PieceType.Rook, color: 'black' }}
      hitMs={300}
      landMs={500}
      orientation="white"
    />
  ),
  'a mate': <Celebration {...at} />,
  'the labels': <SmartLabels layout={layout} orientation="white" focusLevel={null} />,
  'the lobby, a side taken': (
    <LobbyScene
      view={{
        beat: 'choose',
        taken: { white: true, black: false },
        mine: 'white',
        hover: null,
        toss: null,
        seat: 'white',
      }}
      anchors={{ current: null }}
      canvasHost={{ current: null }}
    />
  ),
};

it.each(Object.keys(PARTS))('holds no canvas that has gone: %s', async (name) => {
  const draw = async () => {
    const view = await ReactThreeTestRenderer.create(PARTS[name]);
    const drawn = drawnWith(view.scene.instance as unknown as Object3D);
    return { drawn, view };
  };
  const renderer = () => {};
  const { drawn, view } = await draw();
  for (const resource of drawn.keys()) resource.addEventListener('dispose', renderer);
  await view.unmount();
  // The next canvas draws with some of the same
  const again = [...(await draw()).drawn].filter(([resource]) => drawn.has(resource));
  expect(again).not.toHaveLength(0);
  const holding = again.filter(([resource]) => resource.hasEventListener('dispose', renderer));
  expect(holding.map(([, what]) => what)).toEqual([]);
});
