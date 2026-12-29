import { describe, expect, it } from 'vitest';
import ReactThreeTestRenderer from '@react-three/test-renderer';
import { Color, CustomBlending, Mesh, ShaderMaterial, Vector3 } from 'three';
import type { Object3D } from 'three';
import { PieceType } from '../../engine/pieces';
import { BACKDROP_END } from './backdropCache';
import { LAYER, lyingOrder, sheetOrder } from './layers';
import { FRAME } from './palette';
import { PieceBody } from './pieces';
import { Levels } from './plates';
import { lightness, SQUARES } from './squares';

// Five checkers seen through one another add up to a plaid, so a board covers
// the ones behind it. The order they are drawn in is what decides it: garden,
// boards from the farthest to the nearest, each with the light lying on it,
// and the pieces whole over all of them.

const meshes = (root: Object3D) => {
  const out: Mesh[] = [];
  root.traverse((o) => {
    if ((o as Mesh).isMesh) out.push(o as Mesh);
  });
  return out;
};
const LUMA = new Vector3(0.2126, 0.7152, 0.0722);
const shaderOf = (m: Mesh) => m.material as ShaderMaterial;

const mountLevels = async (focusLevel: number | null, eye: number) => {
  const r = await ReactThreeTestRenderer.create(<Levels focusLevel={focusLevel} />, {
    camera: { position: [0, eye, 12] },
  });
  await ReactThreeTestRenderer.act(async () => {
    await r.advanceFrames(40, 0.016);
  });
  const all = meshes(r.scene.instance as unknown as Object3D);
  const sheets = all
    .filter((m) => 'uCover' in (shaderOf(m).uniforms ?? {}))
    .sort((a, b) => shaderOf(a).uniforms.uLevel.value - shaderOf(b).uniforms.uLevel.value);
  return { sheets, edges: all.filter((m) => Array.isArray(m.material)) };
};

describe('the boards', () => {
  it('draw after the garden and before every piece, whatever the eye’s height', () => {
    for (const eye of [-30, FRAME.levelY[0], 0, FRAME.levelY[3] + 0.4, 9, 400]) {
      for (const y of FRAME.levelY) {
        expect(sheetOrder(y, eye)).toBeGreaterThan(BACKDROP_END + 1);
        expect(sheetOrder(y, eye)).toBeLessThanOrEqual(LAYER.plate);
      }
    }
    expect(LAYER.plate).toBeLessThan(0);
  });

  it.each([
    ['above them all', FRAME.levelY[4] + 5, [0, 1, 2, 3, 4]],
    ['below them all', FRAME.levelY[0] - 5, [4, 3, 2, 1, 0]],
  ])('draw from the farthest to the nearest, seen from %s', async (_, eye, order) => {
    const { sheets, edges } = await mountLevels(null, eye);
    expect(sheets).toHaveLength(5);
    const drawn = [0, 1, 2, 3, 4].sort((a, b) => sheets[a].renderOrder - sheets[b].renderOrder);
    expect(drawn).toEqual(order);
    for (const m of sheets) {
      // In three.js's opaque list, which comes before anything see-through,
      // yet blended, and hiding nothing by depth
      expect(shaderOf(m).transparent).toBe(false);
      expect(shaderOf(m).blending).toBe(CustomBlending);
      expect(shaderOf(m).depthWrite).toBe(false);
    }
    // Their edges stay over the pieces behind them
    expect(edges).toHaveLength(5);
    for (const e of edges) expect(e.renderOrder).toBeGreaterThan(0);
  });

  it('on either side of an eye among them, the nearer covers the farther', () => {
    const eye = FRAME.levelY[2] + 0.3;
    expect(sheetOrder(FRAME.levelY[0], eye)).toBeLessThan(sheetOrder(FRAME.levelY[1], eye));
    expect(sheetOrder(FRAME.levelY[1], eye)).toBeLessThan(sheetOrder(FRAME.levelY[2], eye));
    expect(sheetOrder(FRAME.levelY[4], eye)).toBeLessThan(sheetOrder(FRAME.levelY[3], eye));
  });

  it('opens the others while the pointer is on one', async () => {
    const { sheets } = await mountLevels(2, 6);
    expect(sheets.map((m) => shaderOf(m).uniforms.uFocus.value)).toEqual([0, 0, 1, 0, 0]);
    expect(sheets.map((m) => shaderOf(m).uniforms.uDim.value)).toEqual([1, 1, 0, 1, 1]);
  });

  it('have the same contrast on every level, and never one much lighter than another', async () => {
    const { sheets } = await mountLevels(null, 6);
    const of = (name: string) =>
      sheets.map((m) => {
        const c: Color = shaderOf(m).uniforms[name].value;
        return new Vector3(c.r, c.g, c.b).dot(LUMA);
      });
    const [light, dark] = [of('uLight'), of('uDark')];
    light.forEach((l, z) => expect(l / dark[z]).toBeCloseTo(light[0] / dark[0], 5));
    expect(light[0]).toBeGreaterThan(4 * dark[0]);
    expect(Math.max(...light) / Math.min(...light)).toBeLessThan(1.5);
  });
});

describe('the light round a piece’s foot', () => {
  const LYING = ['footlight', 'hover', 'check', 'form'] as const;

  it('lies on its own board: over it, and under every nearer one', () => {
    for (const eye of [-9, -2, FRAME.levelY[1] + 0.2, FRAME.levelY[3] - 0.1, 6, 30])
      for (const what of LYING)
        for (const y of FRAME.levelY) {
          const at = lyingOrder(what, y, eye);
          expect(at).toBeGreaterThan(sheetOrder(y, eye));
          expect(at).toBeLessThan(0);
          for (const other of FRAME.levelY)
            if (Math.abs(other - eye) < Math.abs(y - eye) - 1e-6)
              expect(at).toBeLessThan(sheetOrder(other, eye));
        }
  });

  it('is drawn there, beneath the pieces, on whichever level the piece stands', async () => {
    const eye = 7;
    for (const level of [0, 3]) {
      const r = await ReactThreeTestRenderer.create(
        <PieceBody
          type={PieceType.Rook}
          color="black"
          level={level}
          hovered
          inCheck={false}
          selected={false}
        />,
        { camera: { position: [0, eye, 12] } },
      );
      await ReactThreeTestRenderer.act(async () => {
        await r.advanceFrames(20, 0.016);
      });
      const lights = meshes(r.scene.instance as unknown as Object3D).filter((m) => {
        const u = shaderOf(m).uniforms ?? {};
        return 'uFloor' in u || 'uPool' in u;
      });
      expect(lights).toHaveLength(2);
      const y = FRAME.levelY[level];
      expect(lights.map((m) => m.renderOrder)).toEqual([
        lyingOrder('footlight', y, eye),
        lyingOrder('hover', y, eye),
      ]);
      for (const m of lights) {
        expect(shaderOf(m).transparent).toBe(false);
        expect(shaderOf(m).depthWrite).toBe(false);
      }
      expect(shaderOf(lights[0]).uniforms.uLight.value.equals(SQUARES[level].lightLit)).toBe(true);
    }
  });

  it('is only its square made lighter, by one step on every square of every board', () => {
    const at = (c: Color) => new Vector3(c.r, c.g, c.b);
    const steps = SQUARES.flatMap((s) =>
      [
        [s.light, s.lightLit],
        [s.dark, s.darkLit],
      ].map(([plain, lit]) => {
        // The square's own colour, brighter
        expect(at(lit).normalize().distanceTo(at(plain).normalize())).toBeLessThan(1e-6);
        return lightness(at(lit).dot(LUMA)) - lightness(at(plain).dot(LUMA));
      }),
    );
    for (const step of steps) expect(step).toBeCloseTo(steps[0], 5);
    expect(steps[0]).toBeGreaterThan(0);
  });
});
