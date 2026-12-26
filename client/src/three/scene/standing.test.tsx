import { describe, expect, it } from 'vitest';
import { Color, Group, MaxEquation, Vector3 } from 'three';
import { PieceType } from '../../engine/pieces';
import { noRaycast } from '../noRaycast';
import { mirroredPiece } from './grounding';
import { LAYER } from './layers';
import { FRAME } from './palette';
import { imageMaterial, shadeMaterial, Standing } from './standing';

const body = () => ({
  uBand: { value: new Color('#ff0000') },
  uForm: { value: 1 },
  uCheck: { value: 0 },
  uHaze: { value: 0 },
  uHover: { value: 0 },
  uHold: { value: 0 },
});

const standOn = () => {
  const uniforms = body();
  const piece = new Group();
  const standing = new Standing(
    shadeMaterial(uniforms, 0.5, 0.2),
    imageMaterial(uniforms, 'white', 0.4),
    mirroredPiece(PieceType.Pawn),
  );
  piece.add(standing);
  return { piece, standing, uniforms };
};

const at = (o: { matrixWorld: Group['matrixWorld'] }) =>
  new Vector3().setFromMatrixPosition(o.matrixWorld);

describe('a piece on its glass', () => {
  const level = 2;
  const plane = FRAME.levelY[level];

  it('lays the shade and the image on the sheet under it, lifted or not', () => {
    const { piece, standing } = standOn();
    for (const lift of [0, 0.4]) {
      piece.position.set(1, plane + lift, -2);
      piece.updateMatrixWorld();
      expect(at(standing.shade).y).toBeCloseTo(plane, 2);
      expect(at(standing.shade).x).toBe(1);
      expect(standing.shade.material.uniforms.uLift.value).toBeCloseTo(lift);
      expect(at(standing.image).y).toBeCloseTo(plane - lift);
      expect(standing.image.material.uniforms.uPlane.value).toBe(plane);
      expect(standing.image.material.uniforms.uLevel.value).toBe(level);
    }
  });

  it('throws no upright shade from a fallen piece', () => {
    const { piece, standing } = standOn();
    piece.position.set(0, plane, 0);
    piece.rotation.x = Math.PI / 2;
    piece.updateMatrixWorld();
    expect(standing.shade.material.uniforms.uUpright.value).toBe(0);
  });

  it('draws neither off the glass, and leaves their visibility alone while that holds', () => {
    const { piece, standing } = standOn();
    piece.position.set(4, plane, 0);
    piece.updateMatrixWorld();
    expect([standing.shade.visible, standing.image.visible]).toEqual([false, false]);
    piece.position.set(0, plane, 0);
    piece.updateMatrixWorld();
    expect([standing.shade.visible, standing.image.visible]).toEqual([true, true]);
    // A frame drawn in part hides what lies outside it by the same flag (damage.ts)
    standing.image.visible = false;
    piece.updateMatrixWorld();
    expect(standing.image.visible).toBe(false);
  });

  it('takes no click, writes no depth, and lies under the marks', () => {
    const { standing } = standOn();
    for (const mesh of [standing.shade, standing.image]) {
      expect(mesh.raycast).toBe(noRaycast);
      expect(mesh.material.depthWrite).toBe(false);
      expect(mesh.renderOrder).toBeLessThan(LAYER.shadow);
    }
    // Joined by the brighter, so no fold of the image doubles
    expect(standing.image.material.blendEquation).toBe(MaxEquation);
  });

  it("follows the body's own uniforms", () => {
    const { standing, uniforms } = standOn();
    expect(standing.shade.material.uniforms.uForm).toBe(uniforms.uForm);
    expect(standing.image.material.uniforms.uCheck).toBe(uniforms.uCheck);
  });
});
