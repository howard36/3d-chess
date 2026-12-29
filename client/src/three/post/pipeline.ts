import {
  BufferAttribute,
  BufferGeometry,
  HalfFloatType,
  LinearFilter,
  Mesh,
  NoBlending,
  NormalBlending,
  OrthographicCamera,
  ShaderMaterial,
  SRGBColorSpace,
  Vector2,
  Vector4,
  WebGLRenderTarget,
} from 'three';
import type { Camera, Object3D, WebGLRenderer } from 'three';
import type { Rect } from '../scene/damage';
import { drawsByTiles, hasFastGpu } from './quality';
import { reachesOf } from './reach';
import {
  BLEND_FRAGMENT,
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
//   as for its draws, and the finish runs after the frame's last pass, over
//   what each change can reach through bloom (reach.ts); a frame in which
//   nothing changed leaves the canvas as it is.
// - The garden's copy is taken from the target in the middle of the scene's
//   draw (copyScene).

/** Bloom's sizes, each half the last: from a quarter of the canvas to a thirty-second. */
const BLOOM_LEVELS = 4;
/** How much of the bloom is laid over the scene. */
const BLOOM = 0.55;
/** What each size gives the one above it: wide light falls off, tight light stays bright. */
const BLOOM_SPREAD = 0.82;
/** How far the corners fall off. */
const VIGNETTE = 0.15;

export interface FinishOptions {
  /** The vignette's strength (0: none, for a picture that is cropped and scaled to any window: the start page's). */
  vignette?: number;
}

export interface Pipeline {
  /** The scene's picture, as the last frame left it. */
  target: WebGLRenderTarget;
  /** Refines the picture at rest (refine.ts). */
  refine: {
    /** Starts from the picture on screen. */
    begin: () => void;
    /** Draws the scene again (whole) and gives it `share` of the average. */
    add: (scene: Object3D, camera: Camera, share: number) => void;
    /** Shows the average, and leaves the scene's own picture as a frame would. */
    end: (scene: Object3D, camera: Camera) => void;
  };
  options: Required<FinishOptions>;
  /**
   * The passes' materials, their programs handed to the GPU as the pipeline
   * was made: read back with the scene's before its first frame (linkAhead),
   * or the first pass would wait on everything that frame had drawn.
   */
  materials: readonly ShaderMaterial[];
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

/**
 * Tells the GPU that the samples and the depth of a scene just drawn (and
 * resolved by three.js) are done with: every frame draws its own, a frame
 * drawn in part as well, whose resolve keeps to its scissor. A GPU that draws
 * by tiles (a phone's) need then neither write them out nor read them back.
 * For such a GPU alone (drawsByTiles): the browser clears what was let go
 * before it is drawn again, all of it, which costs a tile next to nothing but
 * took software longer than most frames drawn in part.
 */
const discardSamples = (gl: WebGLRenderer, target: WebGLRenderTarget) => {
  const context = gl.getContext() as WebGL2RenderingContext;
  const state = gl.properties.get(target) as TargetState;
  const samples = state.__webglMultisampledFramebuffer;
  // (without a framebuffer of samples, WEBGL_multisampled_render_to_texture's, the colour is the picture itself)
  gl.state.bindFramebuffer(context.DRAW_FRAMEBUFFER, samples ?? state.__webglFramebuffer ?? null);
  context.invalidateFramebuffer(
    context.DRAW_FRAMEBUFFER,
    samples ? [context.COLOR_ATTACHMENT0, context.DEPTH_ATTACHMENT] : [context.DEPTH_ATTACHMENT],
  );
};

const screenTriangle = () => {
  const g = new BufferGeometry();
  g.setAttribute(
    'position',
    new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3),
  );
  return g;
};

const pass = (fragmentShader: string, uniforms: ShaderMaterial['uniforms']) =>
  new ShaderMaterial({
    uniforms,
    vertexShader: SCREEN_VERTEX,
    fragmentShader,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    blending: NoBlending,
  });

/** A pass over the scene's picture as one over the average of it (shaders.ts), its uniforms shared. */
const packed = (over: ShaderMaterial) => {
  const m = pass(over.fragmentShader, over.uniforms);
  m.defines = { PACKED: '' };
  return m;
};

/** Samples a pixel of the scene takes: the edges of glass and pieces, as the canvas's own antialiasing gave. */
const SAMPLES = 4;

const buffer = new Vector2();
const scissor = new Vector4();
const px = new Vector4();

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
  // Each size's own light, and with the wider light below it added (the
  // widest has none): apart, so a frame worked out in part reads a whole
  // frame's values at its edges
  const down = Array.from({ length: BLOOM_LEVELS }, () => copyTarget(1, 1));
  const up = down.map((own, i) => (i === BLOOM_LEVELS - 1 ? own : copyTarget(1, 1)));

  const texel = () => ({ value: new Vector2() });
  const bright = pass(BRIGHT_FRAGMENT, {
    uMap: { value: target.texture },
    uTexel: texel(),
  });
  const halve = pass(DOWN_FRAGMENT, { uMap: { value: null }, uTexel: texel() });
  const widen = pass(UP_FRAGMENT, {
    uMap: { value: null },
    uOver: { value: null },
    uTexel: texel(),
    uGain: { value: BLOOM_SPREAD },
  });
  const finish = pass(FINISH_FRAGMENT, {
    uMap: { value: target.texture },
    uBloomMap: { value: up[0].texture },
    uBloom: { value: BLOOM },
    uVignette: { value: 0 },
    uLens: { value: new Vector4() },
  });
  // The same for the average the refining keeps (refine.ts)
  const brightAverage = packed(bright);
  const finishAverage = packed(finish);
  const quad = new Mesh(screenTriangle(), bright);
  quad.frustumCulled = false;
  const eye = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const draw = gl.render;

  const setSize = (width: number, height: number) => {
    target.setSize(width, height);
    [down, up].forEach((chain) =>
      chain.forEach((level, i) => {
        const by = 4 * 2 ** i;
        level.setSize(Math.max(1, Math.ceil(width / by)), Math.max(1, Math.ceil(height / by)));
      }),
    );
  };

  /** A pass of `material`, reading `source`, over `rect` of `to`. */
  const run = (
    material: ShaderMaterial,
    source: WebGLRenderTarget,
    to: WebGLRenderTarget,
    rect: Rect,
  ) => {
    material.uniforms.uMap.value = source.texture;
    (material.uniforms.uTexel.value as Vector2).set(1 / source.width, 1 / source.height);
    quad.material = material;
    to.scissorTest = true;
    to.scissor.set(rect.x, rect.y, rect.w, rect.h);
    gl.setRenderTarget(to);
    draw.call(gl, quad, eye);
  };

  /** What this frame's passes over the scene have drawn so far (px). */
  let drawn: Rect[] = [];

  /** The pictures of a board at rest, averaged (refine.ts): allocated by the first. */
  let average: WebGLRenderTarget | null = null;
  const blend = pass(BLEND_FRAGMENT, {
    uMap: { value: target.texture },
    uTexel: texel(),
    uShare: { value: 1 },
  });
  blend.blending = NormalBlending;
  blend.transparent = true;

  const finishFrame = (rects: Rect[], source = target) => {
    const { autoReset } = gl.info;
    const { autoClear } = gl;
    // (what three.js counts of a frame is the scene's draws and these)
    gl.info.autoReset = false;
    gl.autoClear = false;
    // One size after the next, as a rect's light may lie in another's reach
    const reaches = reachesOf(rects, target, down);
    const averaged = source !== target;
    for (const { down: at } of reaches)
      run(averaged ? brightAverage : bright, source, down[0], at[0]);
    for (let i = 1; i < BLOOM_LEVELS; i++)
      for (const { down: at } of reaches) run(halve, down[i - 1], down[i], at[i]);
    for (let i = BLOOM_LEVELS - 2; i >= 0; i--) {
      widen.uniforms.uOver.value = down[i].texture;
      for (const { up: at } of reaches) run(widen, up[i + 1], up[i], at[i]);
    }
    finish.uniforms.uMap.value = source.texture;
    finish.uniforms.uVignette.value = options.vignette;
    const across = 2 / Math.hypot(target.width, target.height);
    (finish.uniforms.uLens.value as Vector4).set(
      across,
      across,
      (-across * target.width) / 2,
      (-across * target.height) / 2,
    );
    quad.material = averaged ? finishAverage : finish;
    gl.setRenderTarget(null);
    const ratio = gl.getPixelRatio();
    for (const { x, y, w, h } of reaches.map((r) => r.finish)) {
      const whole = w >= target.width && h >= target.height;
      if (!whole) {
        gl.setScissor(x / ratio, y / ratio, w / ratio, h / ratio);
        gl.setScissorTest(true);
      }
      draw.call(gl, quad, eye);
      if (!whole) gl.setScissorTest(false);
    }
    gl.autoClear = autoClear;
    gl.info.autoReset = autoReset;
  };

  /** The scene into its target. */
  const drawScene = (scene: Object3D, camera: Camera) => {
    gl.setRenderTarget(target);
    try {
      draw.call(gl, scene, camera);
      if (drawsByTiles(gl)) discardSamples(gl, target);
    } finally {
      gl.setRenderTarget(null);
    }
  };

  gl.render = (scene: Object3D, camera: Camera) => {
    // Somewhere else than the canvas, or a context lost: as three.js does
    if (gl.getRenderTarget() !== null || gl.getContext().isContextLost()) {
      draw.call(gl, scene, camera);
      return;
    }
    gl.getDrawingBufferSize(buffer);
    if (buffer.x !== target.width || buffer.y !== target.height) setSize(buffer.x, buffer.y);
    drawScene(scene, camera);
    // (a frame ends a refining under way: drawn whole, the picture its own again)
    scene.userData.stale = false;
    // What it drew: the scissor its onBeforeRender set, or all of it
    const inPart = gl.getScissorTest();
    if (inPart) {
      const s = px.copy(gl.getScissor(scissor)).multiplyScalar(gl.getPixelRatio()).round();
      if (s.z > 0 && s.w > 0) drawn.push({ x: s.x, y: s.y, w: s.z, h: s.w });
    } else drawn = [all()];
    // More of this frame to come (nextPass, backdropCache.tsx): finished after its last pass
    const more = scene.userData.morePasses as (() => boolean) | undefined;
    if (more?.()) return;
    if (drawn.length > 0) {
      gl.setScissorTest(false);
      finishFrame(drawn);
      // Left as the scene's own draw left it, which tells what a frame drew (framePacer.tsx clears it)
      if (inPart) {
        gl.setScissor(scissor);
        gl.setScissorTest(true);
      }
    }
    drawn = [];
  };

  const all = (): Rect => ({ x: 0, y: 0, w: target.width, h: target.height });
  /** The whole scene into its target, outside any frame: nothing in it has changed, nor is taken to have. */
  const redraw = (scene: Object3D, camera: Camera) => {
    scene.userData.refining = true;
    try {
      drawScene(scene, camera);
    } finally {
      scene.userData.refining = false;
    }
  };
  const share = (amount: number) => {
    const { autoClear } = gl;
    gl.autoClear = false;
    blend.uniforms.uShare.value = amount;
    run(blend, target, average!, all());
    // (left on the average, the next frame would be drawn into it)
    gl.setRenderTarget(null);
    gl.autoClear = autoClear;
  };
  const refine: Pipeline['refine'] = {
    begin: () => {
      average ??= copyTarget(target.width, target.height);
      average.setSize(target.width, target.height);
      share(1);
    },
    add: (scene, camera, amount) => {
      // Until the end, the target holds a picture taken aside: a frame that
      // comes meanwhile must draw itself whole
      scene.userData.stale = true;
      redraw(scene, camera);
      share(amount);
    },
    end: (scene, camera) => {
      redraw(scene, camera);
      scene.userData.stale = false;
      finishFrame([all()], average!);
    },
  };

  const materials = [bright, halve, widen, finish, blend, brightAverage, finishAverage];
  // Their programs handed to the GPU now, to be linked by the first frame: each
  // for where it draws, as three.js keeps a program apart for the canvas
  // (the refining's only where it runs: quality.ts)
  const refined = [blend, brightAverage, finishAverage];
  const linked = materials.filter((m) => !refined.includes(m) || hasFastGpu(gl));
  for (const m of linked) {
    quad.material = m;
    gl.setRenderTarget(m === finish || m === finishAverage ? null : down[0]);
    gl.compile(quad, eye);
  }
  gl.setRenderTarget(null);

  const pipeline: Pipeline = {
    target,
    refine,
    options,
    materials: linked,
    dispose: () => {
      average?.dispose();
      pipelines.delete(gl);
      gl.render = draw;
      target.dispose();
      [...down, ...up].forEach((l) => l.dispose());
      materials.forEach((m) => m.dispose());
      quad.geometry.dispose();
    },
  };
  pipelines.set(gl, pipeline);
  return pipeline;
};
