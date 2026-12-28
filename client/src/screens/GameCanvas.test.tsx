import { describe, expect, it, vi } from 'vitest';
import React from 'react';
import ReactThreeTestRenderer from '@react-three/test-renderer';
import type { CanvasProps } from '@react-three/fiber';
import { PerspectiveCamera } from 'three';
import GameCanvas from './GameCanvas';
import { Board } from '../engine';
import { introPlan } from '../three/intro/timeline';
import { gameOpening, posePosition } from '../three/lobby/lobbyMotion';
import { lensShiftOf } from '../three/viewOffset';

// The lobby hands over to the game with the camera at rest on the game's
// first frame, which it works out for itself (lobbyMotion's gameOpening) from
// its own copy of the fit GameCanvas asks FitCameraToBoard for. Here the
// game's canvas opens as it does under the lobby, its own fit and entrance on
// a real camera, and the two must stand in the same place, or the tower jumps
// as the lobby's picture fades off the game's.

// The canvas is the test renderer's, its camera set as the Canvas asks
vi.mock('@react-three/fiber', async (importActual) => {
  const fiber = await importActual<typeof import('@react-three/fiber')>();
  const Canvas = ({ camera, children }: CanvasProps) => {
    const own = fiber.useThree((s) => s.camera) as PerspectiveCamera;
    const { position, fov } = camera as { position: [number, number, number]; fov: number };
    React.useState(() => {
      own.position.set(...position);
      own.fov = fov;
    });
    return children;
  };
  return { ...fiber, Canvas };
});
// All it draws, and the controls, which leave the camera where the fit puts it
vi.mock('../three/Board', () => ({ default: () => null }));
vi.mock('../three/scene/stage', () => ({ Stage: () => null }));
vi.mock('../three/scene/backdropCache', () => ({ BackdropCache: () => null }));
vi.mock('../three/scene/warm', () => ({ WarmPrograms: () => null }));
vi.mock('../three/framePacer', () => ({ PaceOnGpu: () => null }));
vi.mock('../three/CameraControls', () => ({ CameraControls: () => null }));

/** The game's camera on its first frame under the lobby, in a window this size. */
async function firstFrame(width: number, height: number, reduced: boolean) {
  const camera = new PerspectiveCamera();
  const renderer = await ReactThreeTestRenderer.create(
    <GameCanvas
      color="white"
      board={new Board()}
      currentTurn="white"
      lastMove={undefined}
      gameOver={null}
      disabled
      onMove={() => {}}
      onChoosePromotion={() => {}}
      clock={{ plan: introPlan('lobby', reduced), t: 0 }}
      introPaused
      styleTarget={{ current: null }}
      onIntroDone={() => {}}
    />,
    { width, height, camera },
  );
  await ReactThreeTestRenderer.act(async () => renderer.advanceFrames(1, 1 / 60));
  return camera;
}

describe('the game’s first frame', () => {
  // A desktop window, and a phone either way up (on its side the HUD's band is shorter)
  for (const [width, height] of [
    [1280, 720],
    [390, 844],
    [844, 390],
  ]) {
    for (const reduced of [false, true]) {
      it(`is where the lobby leaves its camera, in ${width}x${height}${reduced ? ', motion reduced' : ''}`, async () => {
        const camera = await firstFrame(width, height, reduced);
        const { pose, shift } = gameOpening(width, height, reduced);
        const at = posePosition(pose);
        camera.position.toArray().forEach((v, i) => expect(v).toBeCloseTo(at[i], 9));
        lensShiftOf(camera).forEach((v, i) => expect(v).toBeCloseTo(shift[i], 9));
      });
    }
  }
});
