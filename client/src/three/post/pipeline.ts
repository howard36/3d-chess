import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  HalfFloatType,
  LinearFilter,
  Mesh,
  NoBlending,
  OrthographicCamera,
  ShaderMaterial,
  SRGBColorSpace,
  Vector2,
  WebGLRenderTarget,
} from 'three';
import type { Camera, Object3D, WebGLRenderer } from 'three';
import {
  BRIGHT_FRAGMENT,
  DOWN_FRAGMENT,
  FINISH_FRAGMENT,
  SCREEN_VERTEX,
  UP_FRAGMENT,
} from './shaders';

// The post pipeline: every canvas's picture (the start page's preview, the
// lobby's, the game's, the tutorial's) is drawn into a half-float target,
// multisampled, where light may go past the display's white, and finished for
// the display from there: bloom, a lens's vignette, the tone curve, a grade
// and a dither (shaders.ts).
//
// installPipeline puts it inside the renderer's own render(), so whoever draws
// a frame (r3f's loop, the frame pacer, a test, the showcase) draws the
// finished picture, and nothing else in the scene need know:
//
// - The scene's shaders write what the display would show (sRGB-encoded), as
//   they do straight to the canvas, so the glass, the marks and the garden
//   blend as they were painted to. three.js writes that to the canvas and to
//   its WebXR targets, linear light to any other: the scene's target says it
//   is one (isXRRenderTarget), which changes nothing else, and keeps every
//   program the same one linked ahead of the first frame (rendererSetup.ts).
// - A frame at rest is still drawn in part (backdropCache.tsx, damage.ts): the
//   target keeps the scene's last picture, the scissor holds for its resolve
//   as for its draws, and the finish runs once, after the frame's last pass.
//   Bloom reaches past what changed, so the finish is always whole.
// - The garden's copy is taken from the target in the middle of the scene's
//   draw (copyScene).

/** Bloom's sizes, each half the last: from a quarter of the canvas to a sixty-fourth. */
const BLOOM_LEVELS = 5;
/** How much of the bloom is laid over the scene. */
const BLOOM = 0.55;
/** What each size gives the one above it: wide light falls off, tight light stays bright. */
const BLOOM_SPREAD = 0.82;
/** How far the corners fall off. */
const VIGNETTE = 0.3;

export interface FinishOptions {
  /** The vignette's strength (0: none, for a picture that is cropped and scaled to any window: the start page's). */
  vignette?: number;
}

export interface Pipeline {
  target: WebGLRenderTarget;
  options: Required<FinishOptions>;
  dispose: () => void;
}

const pipelines = new WeakMap<object, Pipeline>();

/** The renderer's pipeline, if one is installed. */
export const pipelineOf = (gl: object) => pipelines.get(gl) ?? null;

/** Whether the renderer is drawing the canvas's own picture (straight to it, or to the pipeline's scene target). */
export const drawingCanvas = (gl: Pick<WebGLRenderer, 'getRenderTarget'>) => {
  const to = gl.getRenderTarget();
  return to === null || to === pipelineOf(gl)?.target;
};

/** What the garden's copy needs of a target: linear light has no place here, the values are copied as they are. */
const targetOptions = {
  type: HalfFloatType,
  minFilter: LinearFilter,
  magFilter: LinearFilter,
  generateMipmaps: false,
  stencilBuffer: false,
} as const;

/** A target for copyScene: the scene's own format, no depth. */
export const copyTarget = (width: number, height: number) =>
  new WebGLRenderTarget(width, height, { ...targetOptions, depthBuffer: false });

interface TargetState {
  __webglFramebuffer?: WebGLFramebuffer;
  __webglMultisampledFramebuffer?: WebGLFramebuffer;
}

/**
 * Copies what the scene's target holds so far into `to` (copyTarget), in the
 * middle of its draw: its samples resolved, as the canvas's own would be.
 */
export const copyScene = (gl: WebGLRenderer, to: WebGLRenderTarget) => {
  const pipeline = pipelineOf(gl);
  if (!pipeline) return false;
  const context = gl.getContext() as WebGL2RenderingContext;
  gl.initRenderTarget(to);
  const from = gl.properties.get(pipeline.target) as TargetState;
  const source = from.__webglMultisampledFramebuffer ?? from.__webglFramebuffer ?? null;
  const { width, height } = pipeline.target;
  context.bindFramebuffer(context.READ_FRAMEBUFFER, source);
  context.bindFramebuffer(
    context.DRAW_FRAMEBUFFER,
    (gl.properties.get(to) as TargetState).__webglFramebuffer ?? null,
  );
  context.blitFramebuffer(
    0,
    0,
    width,
    height,
    0,
    0,
    width,
    height,
    context.COLOR_BUFFER_BIT,
    context.NEAREST,
  );
  // Back to the scene's, for three.js's record of what is bound as well as WebGL's
  gl.state.bindFramebuffer(context.FRAMEBUFFER, null);
  gl.state.bindFramebuffer(context.FRAMEBUFFER, source);
  return true;
};

const screenTriangle = () => {
  const g = new BufferGeometry();
  g.setAttribute(
    'position',
    new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3),
  );
  return g;
};

const pass = (fragmentShader: string, uniforms: ShaderMaterial['uniforms'], add = false) =>
  new ShaderMaterial({
    uniforms,
    vertexShader: SCREEN_VERTEX,
    fragmentShader,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    // (additive whatever its alpha: three.js's needs a transparent material)
    transparent: add,
    blending: add ? AdditiveBlending : NoBlending,
  });

/** Samples a pixel of the scene takes: the edges of glass and pieces, as the canvas's own antialiasing gave. */
const SAMPLES = 4;

const buffer = new Vector2();

/** Puts the pipeline inside `gl.render` (once a renderer): see the top of this file. */
export const installPipeline = (gl: WebGLRenderer): Pipeline => {
  const known = pipelines.get(gl);
  if (known) return known;
  const options = { vignette: VIGNETTE };
  const target = new WebGLRenderTarget(1, 1, {
    ...targetOptions,
    colorSpace: SRGBColorSpace,
    depthBuffer: true,
    samples: SAMPLES,
    resolveDepthBuffer: false,
  });
  target.texture.name = 'scene';
  (target as WebGLRenderTarget & { isXRRenderTarget?: boolean }).isXRRenderTarget = true;
  const levels = Array.from({ length: BLOOM_LEVELS }, () => copyTarget(1, 1));

  const texel = () => ({ value: new Vector2() });
  const bright = pass(BRIGHT_FRAGMENT, { uMap: { value: target.texture }, uTexel: texel() });
  const down = pass(DOWN_FRAGMENT, { uMap: { value: null }, uTexel: texel() });
  const up = pass(
    UP_FRAGMENT,
    { uMap: { value: null }, uTexel: texel(), uGain: { value: BLOOM_SPREAD } },
    true,
  );
  const finish = pass(FINISH_FRAGMENT, {
    uMap: { value: target.texture },
    uBloomMap: { value: levels[0].texture },
    // Each size adds its own light: a share of their sum
    uBloom: { value: BLOOM },
    uVignette: { value: 0 },
    uAspect: { value: 1 },
  });
  const quad = new Mesh(screenTriangle(), bright);
  quad.frustumCulled = false;
  const eye = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const draw = gl.render;

  const setSize = (width: number, height: number) => {
    target.setSize(width, height);
    levels.forEach((level, i) => {
      const by = 4 * 2 ** i;
      level.setSize(Math.max(1, Math.ceil(width / by)), Math.max(1, Math.ceil(height / by)));
    });
  };

  const run = (material: ShaderMaterial, to: WebGLRenderTarget | null) => {
    quad.material = material;
    gl.setRenderTarget(to);
    draw.call(gl, quad, eye);
  };
  const from = (material: ShaderMaterial, source: WebGLRenderTarget) => {
    material.uniforms.uMap.value = source.texture;
    (material.uniforms.uTexel.value as Vector2).set(1 / source.width, 1 / source.height);
  };

  const finishFrame = () => {
    // The scissor a frame drawn in part leaves is the scene's alone
    gl.setScissorTest(false);
    const { autoReset } = gl.info;
    const { autoClear } = gl;
    // (what three.js counts of a frame is the scene's draws and these)
    gl.info.autoReset = false;
    gl.autoClear = false;
    from(bright, target);
    run(bright, levels[0]);
    for (let i = 1; i < BLOOM_LEVELS; i++) {
      from(down, levels[i - 1]);
      run(down, levels[i]);
    }
    for (let i = BLOOM_LEVELS - 1; i > 0; i--) {
      from(up, levels[i]);
      run(up, levels[i - 1]);
    }
    finish.uniforms.uVignette.value = options.vignette;
    finish.uniforms.uAspect.value = target.width / Math.max(target.height, 1);
    run(finish, null);
    gl.autoClear = autoClear;
    gl.info.autoReset = autoReset;
  };

  gl.render = (scene: Object3D, camera: Camera) => {
    // Somewhere else than the canvas, or a context lost: as three.js does
    if (gl.getRenderTarget() !== null || gl.getContext().isContextLost()) {
      draw.call(gl, scene, camera);
      return;
    }
    gl.getDrawingBufferSize(buffer);
    if (buffer.x !== target.width || buffer.y !== target.height) setSize(buffer.x, buffer.y);
    gl.setRenderTarget(target);
    try {
      draw.call(gl, scene, camera);
    } finally {
      gl.setRenderTarget(null);
    }
    // More of this frame to come (nextPass, backdropCache.tsx): finished after its last pass
    const more = scene.userData.morePasses as (() => boolean) | undefined;
    if (!more?.()) finishFrame();
  };

  const materials = [bright, down, up, finish];
  // Their programs handed to the GPU now, to be linked by the first frame
  for (const m of materials) {
    quad.material = m;
    gl.compile(quad, eye);
  }

  const pipeline: Pipeline = {
    target,
    options,
    dispose: () => {
      pipelines.delete(gl);
      gl.render = draw;
      target.dispose();
      levels.forEach((l) => l.dispose());
      materials.forEach((m) => m.dispose());
      quad.geometry.dispose();
    },
  };
  pipelines.set(gl, pipeline);
  return pipeline;
};
