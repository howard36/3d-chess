import { describe, expect, it, vi } from 'vitest';
import { Matrix4, PerspectiveCamera } from 'three';
import type { WebGLRenderer } from 'three';
import { cover, reachOf } from './reach';
import { isSoftwareRenderer, hasFastGpu } from './quality';
import { halton, jitterAt, REFINE_STEPS } from './refine';
import { aimMotionBlur, cornerTravel, motionBlurMaterial, worldToClip } from './motionBlur';

// The post pipeline's arithmetic (the pipeline itself is checked as drawn:
// e2e/damage.spec.ts compares a frame drawn in part with the same drawn whole).

const full = { width: 1280, height: 720 };
const levels = [0, 1, 2, 3].map((i) => ({
  width: Math.ceil(1280 / (4 * 2 ** i)),
  height: Math.ceil(720 / (4 * 2 ** i)),
}));

describe('what a change reaches', () => {
  it('covers two rects with the smallest that holds both', () => {
    const a = { x: 10, y: 20, w: 30, h: 40 };
    expect(cover(null, a)).toEqual(a);
    expect(cover(a, { x: 0, y: 50, w: 20, h: 40 })).toEqual({ x: 0, y: 20, w: 40, h: 70 });
  });

  it('is everything for a frame drawn whole', () => {
    const { down, up, finish } = reachOf({ x: 0, y: 0, w: 1280, h: 720 }, full, levels);
    down.forEach((r, i) =>
      expect(r).toEqual({ x: 0, y: 0, w: levels[i].width, h: levels[i].height }),
    );
    expect(up[0]).toEqual({ x: 0, y: 0, w: levels[0].width, h: levels[0].height });
    expect(finish).toEqual({ x: 0, y: 0, w: 1280, h: 720 });
  });

  it('is wider than the change, inside the picture, and far short of all of it for a piece', () => {
    const rect = { x: 600, y: 300, w: 60, h: 90 };
    const { down, up, finish } = reachOf(rect, full, levels);
    expect(finish.x).toBeLessThan(rect.x);
    expect(finish.x + finish.w).toBeGreaterThan(rect.x + rect.w);
    expect(finish.y).toBeLessThan(rect.y);
    expect(finish.w * finish.h).toBeLessThan(1280 * 720 * 0.75);
    [...down, ...up].forEach((r) => {
      expect(r.x).toBeGreaterThanOrEqual(0);
      expect(r.y).toBeGreaterThanOrEqual(0);
      expect(Number.isInteger(r.x) && Number.isInteger(r.w)).toBe(true);
    });
  });
});

describe('what a machine is spared', () => {
  it('knows the software renderers', () => {
    expect(isSoftwareRenderer('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)))')).toBe(
      true,
    );
    expect(isSoftwareRenderer('llvmpipe (LLVM 17.0.6, 256 bits)')).toBe(true);
    expect(isSoftwareRenderer('ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified)')).toBe(
      false,
    );
    expect(isSoftwareRenderer('Adreno (TM) 740')).toBe(false);
  });

  it('asks a renderer once, and takes one that won’t say for a real GPU', () => {
    const getContext = vi.fn(() => ({ getExtension: () => null }));
    const gl = { getContext } as unknown as WebGLRenderer;
    expect(hasFastGpu(gl)).toBe(true);
    expect(hasFastGpu(gl)).toBe(true);
    expect(getContext).toHaveBeenCalledOnce();
  });
});

describe('the pictures a board at rest is averaged from', () => {
  it('are each taken elsewhere in the pixel, evenly about its middle', () => {
    expect([1, 2, 3, 4].map((i) => halton(i, 2))).toEqual([0.5, 0.25, 0.75, 0.125]);
    const at = Array.from({ length: REFINE_STEPS - 1 }, (_, i) => jitterAt(i + 1));
    expect(new Set(at.map(String)).size).toBe(at.length);
    at.flat().forEach((v) => expect(Math.abs(v)).toBeLessThanOrEqual(0.5));
    const mean = (k: 0 | 1) => at.reduce((sum, p) => sum + p[k], 0) / at.length;
    expect(Math.abs(mean(0))).toBeLessThan(0.1);
    expect(Math.abs(mean(1))).toBeLessThan(0.1);
  });
});

describe('the garden’s motion blur', () => {
  const view = (deg: number) => {
    const c = new PerspectiveCamera(36, 16 / 9, 0.1, 1000);
    c.position.set(20 * Math.sin((deg * Math.PI) / 180), 8, 20 * Math.cos((deg * Math.PI) / 180));
    c.lookAt(0, 0, 0);
    c.updateMatrixWorld();
    return c;
  };
  const size = { width: 1280, height: 720 };

  it('measures how far the picture moved', () => {
    const last = worldToClip(view(0), new Matrix4());
    expect(cornerTravel(view(0), last, 720, 16 / 9)).toBeLessThan(0.01);
    const one = cornerTravel(view(1), last, 720, 16 / 9);
    // A degree is a 36th of the picture's height, near enough, more at the corners
    expect(one).toBeGreaterThan(18);
    expect(one).toBeLessThan(40);
    expect(cornerTravel(view(2), last, 720, 16 / 9)).toBeGreaterThan(one * 1.8);
  });

  it('smears a view that turns, not one that rests or that jumped', () => {
    const material = motionBlurMaterial();
    const last = worldToClip(view(0), new Matrix4());
    expect(aimMotionBlur(material, view(0), last, size)).toBe(false);
    expect(aimMotionBlur(material, view(1), last, size)).toBe(true);
    expect(aimMotionBlur(material, view(90), last, size)).toBe(false);
  });
});
