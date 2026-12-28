import { describe, expect, it } from 'vitest';
import ReactThreeTestRenderer from '@react-three/test-renderer';
import { Color, CustomBlending, Mesh, ShaderMaterial, Vector3 } from 'three';
import type { Object3D } from 'three';
import { PieceType } from '../../engine/pieces';
import { BACKDROP_END } from './backdropCache';
import { SQUARES } from './boardLook';
import { LAYER, sheetOrder } from './layers';
import { FRAME, LEVEL_COLORS } from './palette';
import { PieceBody } from './pieces';
import { Levels } from './plates';

// Five checkers seen through one another add up to a plaid, so a board covers
// the ones behind it. The order they are drawn in is what decides it: garden,
// boards from the farthest to the nearest, each piece's own square and the
// light on it, and the pieces whole over all of them.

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
        expect(sheetOrder(y, eye)).toBeLessThan(LAYER.footing);
      }
    }
    expect(LAYER.footing).toBeLessThan(0);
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

describe('a piece’s footing', () => {
  it('is its own level’s square and light, over every board and under every piece', async () => {
    for (const level of [0, 3]) {
      const r = await ReactThreeTestRenderer.create(
        <PieceBody
          type={PieceType.Rook}
          color="black"
          level={level}
          hovered={false}
          inCheck={false}
          selected={false}
        />,
      );
      await ReactThreeTestRenderer.act(async () => {
        await r.advanceFrames(3, 0.016);
      });
      const [footing] = meshes(r.scene.instance as unknown as Object3D).filter(
        (m) => 'uOpen' in (shaderOf(m).uniforms ?? {}),
      );
      const u = shaderOf(footing).uniforms;
      expect(u.uColor.value.getHexString()).toBe(new Color(LEVEL_COLORS[level]).getHexString());
      expect(u.uLight.value.equals(SQUARES[level].light)).toBe(true);
      expect(u.uDark.value.equals(SQUARES[level].dark)).toBe(true);
      expect(u.uShow.value).toBe(1);
      expect(shaderOf(footing).transparent).toBe(false);
      expect(shaderOf(footing).depthWrite).toBe(false);
      expect(footing.renderOrder).toBeLessThan(0);
      for (const eye of [-5, 0, 9])
        for (const y of FRAME.levelY)
          expect(footing.renderOrder).toBeGreaterThan(sheetOrder(y, eye));
    }
  });

  it('lies as its board does: a nearer level’s over a farther one’s', () => {
    const eye = FRAME.levelY[4] + 4;
    const orders = FRAME.levelY.map((y) => sheetOrder(y, eye, LAYER.footing));
    expect([...orders].sort((a, b) => a - b)).toEqual(orders);
  });
});
