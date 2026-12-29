import { useLayoutEffect, useMemo, useRef } from 'react';
import type { ReactNode } from 'react';
import { useThree } from '@react-three/fiber';
import {
  BufferAttribute,
  BufferGeometry,
  Group,
  Matrix4,
  Mesh,
  ShaderMaterial,
  Vector2,
} from 'three';
import type { Camera, Material, Object3D, Scene, WebGLRenderer, WebGLRenderTarget } from 'three';
import type { Rect } from './damage';
import { noRaycast } from '../noRaycast';
import { prefersReducedMotion } from '../motion';
import { aimMotionBlur, motionBlurMaterial, worldToClip } from '../post/motionBlur';
import { copyScene, copyTarget, drawingCanvas } from '../post/pipeline';
import { hasFastGpu } from '../post/quality';
import {
  cullOutside,
  damage,
  damageState,
  forgetDamage,
  passes,
  pushAll,
  pushValue,
  restoreCulled,
  same,
} from './damage';

// The garden (Stage: the sky, the ground, the stars, the sculptures and their
// mist) is most of a frame's fill, and it changes only with the camera, the
// drawing buffer and a few uniforms. The marks of play, a move landing and a
// piece picked up all happen with the camera at rest, so a frame then draws
// the garden exactly as the last one did. This keeps a copy instead: the
// first frame drawn with everything the garden depends on unchanged since
// the frame before copies the canvas right after the garden is drawn (the
// garden draws first: every part of it is in three.js's opaque list, below
// the tower's layers), and the frames after it, while that still holds,
// draw the copy in one full-screen pass in place of the garden. The copy is
// the canvas's own resolved pixels written back unchanged, and the garden
// writes no depth, so a frame comes out as the full frame would draw it
// (0 bytes differed at 1280x720), but for one case: where an edge of the
// garden (a tube, a star) and an edge of the tower share a pixel, the
// tower's uncovered samples get the garden's resolved colour, not their
// own, a step of 1 at most. A frame whose camera, buffer or garden differs
// draws the garden as always, and, while the view turns, smears it the way it
// moved (post/motionBlur.ts), the tower over it as sharp as at rest.

/** The garden draws below this renderOrder, the tower at or above it. */
export const BACKDROP_END = -850;

/** A full-screen triangle, drawn with its pixels read straight from the copy. */
const cacheVertex = /* glsl */ `
  void main() {
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }`;

const cacheFragment = /* glsl */ `
  uniform highp sampler2D uCache;
  void main() {
    gl_FragColor = vec4(texelFetch(uCache, ivec2(gl_FragCoord.xy), 0).rgb, 1.0);
  }`;

/** The copy's material: no blending, no depth, no colour conversion. */
export const backdropMaterial = () =>
  new ShaderMaterial({
    uniforms: { uCache: { value: null } },
    vertexShader: cacheVertex,
    fragmentShader: cacheFragment,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });

/**
 * Everything a frame of the garden depends on, as numbers: the camera, the
 * drawing buffer, and each of the garden's objects (shown, placed) and
 * uniforms. Two frames with the same numbers draw the same garden.
 */
export const backdropSignature = (
  gl: Pick<WebGLRenderer, 'getDrawingBufferSize'>,
  camera: Camera,
  garden: Object3D,
  out: number[],
) => {
  out.length = 0;
  const size = gl.getDrawingBufferSize(drawingBuffer);
  out.push(size.x, size.y);
  pushAll(out, camera.matrixWorld.elements);
  pushAll(out, camera.projectionMatrix.elements);
  const materials = new Set<Material>();
  garden.traverse((o) => {
    if (o === garden) return;
    out.push(o.visible ? 1 : 0, (o as Mesh).geometry?.id ?? -1);
    pushAll(out, o.matrixWorld.elements);
    const m = (o as Mesh).material;
    if (m) for (const one of Array.isArray(m) ? m : [m]) materials.add(one);
  });
  for (const m of materials) {
    out.push((m as NumberedMaterial).id, m.version, m.visible ? 1 : 0);
    const uniforms = (m as ShaderMaterial).uniforms;
    if (uniforms) for (const name in uniforms) pushValue(out, uniforms[name].value);
  }
  return out;
};

const drawingBuffer = new Vector2();

/** Every material has a numeric `id` (three's Material.js); @types/three 0.186 leaves it out. */
type NumberedMaterial = Material & { readonly id: number };

/** A triangle covering the whole view (clip space). */
const screenTriangle = () => {
  const g = new BufferGeometry();
  g.setAttribute(
    'position',
    new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3),
  );
  return g;
};

/** A triangle of no area: drawn, it touches no pixel (warmObjects' trick). */
const noTriangle = () => {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(9), 3));
  return g;
};

type Mode = 'plain' | 'capture' | 'cached';

/**
 * The garden (`children`: Stage) drawn from a copy while nothing it depends
 * on changes. See the top of this file. `partial` (a canvas that keeps its
 * picture: preserveDrawingBuffer): a frame drawing the garden from its copy
 * redraws only what changed in the rest of the scene (damage.ts).
 */
export const BackdropCache = ({
  children,
  partial = false,
}: {
  children: ReactNode;
  partial?: boolean;
}) => {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const invalidate = useThree((s) => s.invalidate);
  const garden = useRef<Group>(null);
  const partialRef = useRef(partial);
  partialRef.current = partial;
  const parts = useMemo(() => {
    const material = backdropMaterial();
    const copy = new Mesh(screenTriangle(), material);
    copy.name = 'backdrop-copy';
    copy.renderOrder = -2000;
    copy.frustumCulled = false;
    copy.raycast = noRaycast;
    copy.visible = false;
    // Drawn right after the garden (and before the tower) on the frame that
    // takes the copy; touches no pixel itself
    const take = new Mesh(noTriangle(), material);
    take.name = 'backdrop-take';
    take.renderOrder = BACKDROP_END;
    take.frustumCulled = false;
    take.raycast = noRaycast;
    take.visible = false;
    // Drawn over the garden, and under the tower, while the view turns
    // (post/motionBlur.ts), from the copy taken just before it
    const blurMaterial = motionBlurMaterial();
    const blur = new Mesh(copy.geometry, blurMaterial);
    blur.name = 'backdrop-blur';
    blur.renderOrder = BACKDROP_END + 0.5;
    blur.frustumCulled = false;
    blur.raycast = noRaycast;
    blur.visible = false;
    return { material, copy, take, blur, blurMaterial };
  }, []);

  // In the scene as it is created (a layout effect), so the copy's program
  // is linked with the rest before the first frame (linkBeforeFirstFrame),
  // not in the first frame the camera rests, the page waiting on it
  useLayoutEffect(() => {
    const { material, copy, take, blur, blurMaterial } = parts;
    const blurs = hasFastGpu(gl) && !prefersReducedMotion();
    const state = {
      /** The view of the last frame drawn on the canvas (world to clip), and whether there is one. */
      view: new Matrix4(),
      seen: false,
      last: [] as number[],
      next: [] as number[],
      copied: null as WebGLRenderTarget | null,
      valid: false,
      damage: damageState(),
      /** This frame's rects still to draw, a pass each (nextPass). */
      pending: [] as Rect[],
      /** The next render is one of them. */
      continuing: false,
    };
    const skip = new Set<Object3D>();
    const show = (mode: Mode, blurred = false) => {
      if (garden.current) garden.current.visible = mode !== 'cached';
      copy.visible = mode === 'cached';
      take.visible = mode === 'capture' || blurred;
      blur.visible = blurred;
    };
    // Only what changed is drawn when the garden comes from its copy. Any
    // other frame is drawn whole (the capture copies the whole canvas), and
    // so is the first one drawn from the copy after it: a frame that draws
    // the garden itself may differ from the copy by a step where a garden
    // edge meets a tower edge (the top of this file), and a frame drawn in
    // part over it would keep those pixels where the same frame drawn whole
    // has the copy's
    const drawIn = (renderer: WebGLRenderer, r: Rect) => {
      cullOutside(state.damage, r);
      const ratio = renderer.getPixelRatio();
      renderer.setScissor(r.x / ratio, r.y / ratio, r.w / ratio, r.h / ratio);
      renderer.setScissorTest(true);
    };
    const scissor = (renderer: WebGLRenderer, camera: Camera, mode: Mode) => {
      restoreCulled(state.damage);
      // (rects a frame before left undrawn, should a render have come
      // without its passes: this frame draws them too)
      const left = state.pending;
      state.pending = [];
      if (!partialRef.current || !garden.current) {
        forgetDamage(state.damage);
        return;
      }
      if (mode !== 'cached') {
        forgetDamage(state.damage);
        renderer.setScissorTest(false);
        return;
      }
      const size = renderer.getDrawingBufferSize(drawingBuffer);
      skip.clear();
      skip.add(garden.current).add(copy).add(take).add(blur);
      // (dev only: e2e's damage.spec.ts draws a frame whole to compare it with one drawn in part)
      const whole =
        (import.meta.env.DEV && scene.userData.wholeFrames === true) ||
        // (a refining cut short left its own picture in the target: draw this one's whole)
        scene.userData.stale === true;
      const d = damage(state.damage, scene, skip, camera, size.x, size.y, whole);
      if (d === 'full') {
        renderer.setScissorTest(false);
        return;
      }
      const [first, ...rest] = passes(state.damage, d, left);
      state.pending = rest;
      drawIn(renderer, first ?? { x: 0, y: 0, w: 0, h: 0 });
    };
    // The frame's next pass, if it has one: the next render draws it (the
    // frame pacer renders until there is none)
    scene.userData.nextPass = () => {
      if (state.pending.length === 0) return false;
      state.continuing = true;
      return true;
    };
    // Whether it has one: the post pipeline finishes the frame after its last
    scene.userData.morePasses = () => state.pending.length > 0;
    // The copy is drawn in every frame drawn in part, after three.js has
    // listed what it draws: what scissor() hid is shown again there, so the
    // frame leaves nothing hidden, whoever drew it
    copy.onAfterRender = () => restoreCulled(state.damage);
    take.onAfterRender = (renderer) => {
      const size = renderer.getDrawingBufferSize(drawingBuffer);
      if (!state.copied) {
        state.copied = copyTarget(size.x, size.y);
        material.uniforms.uCache.value = state.copied.texture;
        blurMaterial.uniforms.uMap.value = state.copied.texture;
      }
      state.copied.setSize(size.x, size.y);
      state.valid = copyScene(renderer, state.copied);
    };
    const before = scene.onBeforeRender;
    scene.onBeforeRender = (renderer: WebGLRenderer, s: Scene, camera: Camera, ...rest) => {
      before.call(scene, renderer, s, camera, ...rest);
      const g = garden.current;
      if (state.continuing) {
        state.continuing = false;
        restoreCulled(state.damage);
        show('cached');
        drawIn(renderer, state.pending.shift()!);
        return;
      }
      // The scene drawn again a fraction of a pixel aside (post/refine.ts): whole,
      // the garden itself, and nothing kept here is touched
      if (scene.userData.refining) {
        restoreCulled(state.damage);
        show('plain');
        renderer.setScissorTest(false);
        return;
      }
      // Rendering somewhere else than the canvas: the garden as always
      if (!g || !drawingCanvas(renderer)) {
        show('plain');
        return;
      }
      const next = backdropSignature(renderer, camera, g, state.next);
      let mode: Mode;
      if (!same(next, state.last)) {
        state.valid = false;
        state.next = state.last;
        state.last = next;
        mode = 'plain';
      } else mode = state.valid ? 'cached' : 'capture';
      // Turning: the garden is smeared the way it moved since the last frame
      const size = renderer.getDrawingBufferSize(drawingBuffer);
      const blurred =
        blurs &&
        mode === 'plain' &&
        state.seen &&
        aimMotionBlur(blurMaterial, camera, state.view, { width: size.x, height: size.y });
      worldToClip(camera, state.view);
      state.seen = true;
      show(mode, blurred);
      // (the last picture of a turn is never a smeared one)
      if (blurred) invalidate();
      scissor(renderer, camera, mode);
    };
    // A lost context loses the copy, and the passes a frame had left: three.js
    // draws nothing then, so the pacer's loop ends with one still pending
    const canvas = gl.domElement;
    const lost = () => {
      state.valid = false;
      state.last = [];
      state.continuing = false;
      state.pending = [];
      forgetDamage(state.damage);
    };
    canvas.addEventListener('webglcontextlost', lost);
    canvas.addEventListener('webglcontextrestored', lost);
    scene.add(copy, take, blur);
    return () => {
      canvas.removeEventListener('webglcontextlost', lost);
      canvas.removeEventListener('webglcontextrestored', lost);
      scene.onBeforeRender = before;
      delete scene.userData.nextPass;
      delete scene.userData.morePasses;
      scene.remove(copy, take, blur);
      show('plain');
      state.copied?.dispose();
      copy.geometry.dispose();
      take.geometry.dispose();
      material.dispose();
      blurMaterial.dispose();
    };
  }, [gl, scene, invalidate, parts]);

  return (
    <group ref={garden} name="backdrop">
      {children}
    </group>
  );
};
