import { describe, expect, it, vi } from 'vitest';
import { PerspectiveCamera, Scene } from 'three';
import type { Vector2, Vector4, WebGLRenderer, WebGLRenderTarget } from 'three';
import { drawingCanvas, installPipeline, pipelineOf } from './pipeline';

// What each frame draws into, in order: the scene into its target, the bloom
// down and up, the finish onto the canvas. (What it looks like is e2e's.)

/** A renderer that only takes note of what is drawn where. */
const fakeRenderer = () => {
  let to: WebGLRenderTarget | null = null;
  let scissorTest = false;
  const scissor = { x: 0, y: 0, z: 0, w: 0 };
  const drawn: { what: object; to: WebGLRenderTarget | null }[] = [];
  const gl = {
    autoClear: true,
    info: { autoReset: true },
    compile: vi.fn(),
    getContext: () => ({ isContextLost: () => false }),
    getPixelRatio: () => 1,
    getDrawingBufferSize: (v: Vector2) => v.set(640, 400),
    getRenderTarget: () => to,
    setRenderTarget: (t: WebGLRenderTarget | null) => (to = t),
    getScissorTest: () => scissorTest,
    setScissorTest: (on: boolean) => (scissorTest = on),
    getScissor: (v: Vector4) => v.set(scissor.x, scissor.y, scissor.z, scissor.w),
    setScissor: (x: number | Vector4, y = 0, z = 0, w = 0) =>
      Object.assign(
        scissor,
        typeof x === 'number' ? { x, y, z, w } : { x: x.x, y: x.y, z: x.z, w: x.w },
      ),
    render: (what: Scene) => {
      drawn.push({ what, to });
      (what as Scene & { before?: () => void }).before?.();
    },
  };
  return { gl: gl as unknown as WebGLRenderer, drawn };
};

const setUp = () => {
  const { gl, drawn } = fakeRenderer();
  const pipeline = installPipeline(gl);
  const scene = new Scene() as Scene & { before?: () => void };
  return { gl, drawn, pipeline, scene, camera: new PerspectiveCamera() };
};

describe('the post pipeline', () => {
  it('goes inside a renderer once', () => {
    const { gl, pipeline } = setUp();
    expect(installPipeline(gl)).toBe(pipeline);
    expect(pipelineOf(gl)).toBe(pipeline);
    pipeline.dispose();
    expect(pipelineOf(gl)).toBeNull();
  });

  it('draws the scene into its target, then finishes it onto the canvas', () => {
    const { gl, drawn, pipeline, scene, camera } = setUp();
    gl.render(scene, camera);
    expect(drawn[0]).toEqual({ what: scene, to: pipeline.target });
    expect(pipeline.target.width).toBe(640);
    expect(drawn.filter((d) => d.what === scene)).toHaveLength(1);
    expect(drawn.filter((d) => d.to === null)).toEqual([drawn[drawn.length - 1]]);
    expect(gl.getRenderTarget()).toBeNull();
    expect(drawingCanvas(gl)).toBe(true);
  });

  it('leaves a render somewhere else alone', () => {
    const { gl, drawn, scene, camera, pipeline } = setUp();
    const other = { name: 'another target' } as unknown as WebGLRenderTarget;
    gl.setRenderTarget(other);
    expect(drawingCanvas(gl)).toBe(false);
    gl.render(scene, camera);
    expect(drawn).toEqual([{ what: scene, to: other }]);
    pipeline.dispose();
  });

  it('finishes a frame of several passes once, after the last, and leaves its scissor to be read', () => {
    const { gl, drawn, scene, camera } = setUp();
    gl.render(scene, camera);
    let left = 1;
    scene.before = () => {
      gl.setScissor(10, 20, 30, 40);
      gl.setScissorTest(true);
    };
    scene.userData.morePasses = () => left-- > 0;
    drawn.length = 0;
    gl.render(scene, camera);
    expect(drawn).toHaveLength(1);
    gl.render(scene, camera);
    expect(drawn.filter((d) => d.to === null)).toHaveLength(1);
    expect(gl.getScissorTest()).toBe(true);
    const seen: number[] = [];
    gl.getScissor({ set: (...v: number[]) => seen.push(...v) } as unknown as Vector4);
    expect(seen).toEqual([10, 20, 30, 40]);
  });

  it('draws nothing more when a frame at rest changed nothing', () => {
    const { gl, drawn, scene, camera } = setUp();
    scene.before = () => {
      gl.setScissor(0, 0, 0, 0);
      gl.setScissorTest(true);
    };
    gl.render(scene, camera);
    expect(drawn).toHaveLength(1);
  });

  it('refines at rest, the next frame drawn on the canvas again, whole', () => {
    const { gl, drawn, scene, camera, pipeline } = setUp();
    gl.render(scene, camera);
    pipeline.refine.begin();
    // (left on the average, the next frame would have been drawn into it)
    expect(gl.getRenderTarget()).toBeNull();
    pipeline.refine.add(scene, camera, 0.5);
    expect(gl.getRenderTarget()).toBeNull();
    // A frame that comes meanwhile: nothing it kept from before is good
    expect(scene.userData.stale).toBe(true);
    drawn.length = 0;
    gl.render(scene, camera);
    expect(drawn[0].to).toBe(pipeline.target);
    expect(drawn[drawn.length - 1].to).toBeNull();
    expect(scene.userData.stale).toBe(false);
    // Ended, the average is shown and the target holds the scene's own picture
    pipeline.refine.add(scene, camera, 0.5);
    drawn.length = 0;
    pipeline.refine.end(scene, camera);
    expect(drawn[0]).toEqual({ what: scene, to: pipeline.target });
    expect(drawn[drawn.length - 1].to).toBeNull();
    expect(scene.userData.stale).toBe(false);
    expect(scene.userData.refining).toBe(false);
  });
});
