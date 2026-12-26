import { Matrix4 } from 'three';
import type { PerspectiveCamera, Scene, WebGLRenderer } from 'three';
import { afterGpu } from '../scene/programs';
import { pipelineOf } from './pipeline';
import { everyEffect, hasFastGpu } from './quality';

// Temporal antialiasing for a board that stands still. The game draws a frame
// only when something changes, so there is no stream of frames to blend as an
// ordinary TAA does (and none of its ghosts on the glass's thin lines). It has
// the opposite: a picture a player looks at for minutes. So once the view has
// rested for a moment, the same picture is drawn a few more times, each a
// fraction of a pixel aside, and averaged into the one on screen: four samples
// an edge become forty, and the carving's highlights, the frost's grain and
// the far lines come out clean. A frame drawn meanwhile ends it, and it starts
// over when the view rests again; the pictures are drawn one at a time, each
// only once the GPU has finished the last, so nothing the player does waits
// behind them. A GPU that takes long over a frame is left alone.

/** How long the view rests before it is refined (ms). */
const REST_MS = 220;
/** The pictures averaged, the one on screen included. */
export const REFINE_STEPS = 10;
/** A GPU slower than this over one picture (ms) refines no more. */
const SLOW_MS = 45;

/** Halton's sequence: points that fill the pixel evenly, however many are taken. */
export const halton = (index: number, base: number) => {
  let f = 1;
  let r = 0;
  for (let i = index; i > 0; i = Math.floor(i / base)) {
    f /= base;
    r += f * (i % base);
  }
  return r;
};

/** Where in the pixel the `step`th picture is taken from (px off its middle). */
export const jitterAt = (step: number): [number, number] => [
  halton(step, 2) - 0.5,
  halton(step, 3) - 0.5,
];

const projection = new Matrix4();
const inverse = new Matrix4();

/** Runs `draw` with the view `x`, `y` px aside (the projection alone: nothing in the scene has moved). */
const drawAside = (
  camera: PerspectiveCamera,
  [x, y]: [number, number],
  size: { width: number; height: number },
  draw: () => void,
) => {
  projection.copy(camera.projectionMatrix);
  inverse.copy(camera.projectionMatrixInverse);
  camera.projectionMatrix.elements[8] += (2 * x) / size.width;
  camera.projectionMatrix.elements[9] += (2 * y) / size.height;
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  try {
    draw();
  } finally {
    camera.projectionMatrix.copy(projection);
    camera.projectionMatrixInverse.copy(inverse);
  }
};

/**
 * Refines the canvas's picture whenever it rests: `drawn()` after each of its
 * frames starts the wait over. Returns the stop.
 */
export const refineAtRest = (gl: WebGLRenderer, scene: Scene, camera: PerspectiveCamera) => {
  const pipeline = pipelineOf(gl);
  if (!pipeline || !hasFastGpu(gl)) return { drawn: () => {}, stop: () => {} };
  let turn = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let slow = false;
  /* eslint-disable no-restricted-properties, no-restricted-globals -- how long the GPU takes, and a wait for the canvas to rest: no animation */
  const step = (n: number, mine: number) => {
    if (mine !== turn || gl.getContext().isContextLost()) return;
    const began = performance.now();
    if (n === 1) pipeline.refine.begin();
    if (n < REFINE_STEPS)
      drawAside(camera, jitterAt(n), pipeline.target, () =>
        pipeline.refine.add(scene, camera, 1 / (n + 1)),
      );
    else pipeline.refine.end(scene, camera);
    if (n === REFINE_STEPS) {
      // (for a recording that waits for it)
      gl.domElement.dataset.refined = 'done';
      return;
    }
    afterGpu(gl, (done) => {
      if (!done || mine !== turn) return;
      slow = performance.now() - began > SLOW_MS && !everyEffect();
      // (too slow to go on: the scene's own picture is put back, the next frame's to change in part)
      if (slow) pipeline.refine.end(scene, camera);
      else step(n + 1, mine);
    });
  };
  const drawn = () => {
    const mine = ++turn;
    if (gl.domElement.dataset.refined) delete gl.domElement.dataset.refined;
    clearTimeout(timer);
    if (slow) return;
    timer = setTimeout(() => step(1, mine), REST_MS);
  };
  const stop = () => {
    turn++;
    clearTimeout(timer);
  };
  /* eslint-enable no-restricted-properties, no-restricted-globals */
  return { drawn, stop };
};
