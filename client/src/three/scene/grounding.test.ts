import { describe, expect, it } from 'vitest';
import { BufferGeometry, Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { PieceType } from '../../engine/pieces';
import { coarseLower, glassUnder, MIRRORED_SHARE, mirroredPiece, mirrorIn } from './grounding';
import { wholePiece } from './occlusion';
import { FRAME } from './palette';

const topOf = (g: BufferGeometry) => {
  g.computeBoundingBox();
  return g.boundingBox!.max.y;
};

describe('glassUnder', () => {
  const levels = FRAME.levelY;

  it('is the sheet a piece stands on', () => {
    for (const y of levels) expect(glassUnder(y)).toBe(y);
  });

  it('is the sheet below a lifted or gliding piece, until it reaches the next', () => {
    expect(glassUnder(levels[1] + 0.4)).toBe(levels[1]);
    expect(glassUnder((levels[1] + levels[2]) / 2)).toBe(levels[1]);
    expect(glassUnder(levels[2] - 0.01)).toBe(levels[2]);
  });

  it('is none below the lowest sheet', () => {
    expect(glassUnder(levels[0] - 1)).toBeNull();
  });
});

describe('mirrorIn', () => {
  it('stands every point of the body as far under the sheet as it is over it', () => {
    const plane = FRAME.levelY[3];
    // Lifted, turned and falling, all at once
    const body = new Matrix4().compose(
      new Vector3(1, plane + 0.3, -2),
      new Quaternion().setFromEuler(new Euler(0.4, 1.1, -0.2)),
      new Vector3(0.8, 0.8, 0.8),
    );
    const image = mirrorIn(plane, body, new Matrix4());
    for (const p of [new Vector3(), new Vector3(0.2, 0.7, -0.1), new Vector3(-0.3, 0.1, 0.25)]) {
      const at = p.clone().applyMatrix4(body);
      const mirrored = p.clone().applyMatrix4(image);
      expect(mirrored.x).toBeCloseTo(at.x);
      expect(mirrored.z).toBeCloseTo(at.z);
      expect(mirrored.y - plane).toBeCloseTo(plane - at.y);
    }
  });

  it('turns the faces inside out, which three.js reads off the determinant', () => {
    expect(mirrorIn(2, new Matrix4(), new Matrix4()).determinant()).toBeLessThan(0);
  });
});

describe('the image of a piece', () => {
  it.each(Object.values(PieceType))('shares the %s and draws far less of it', (type) => {
    const whole = wholePiece(type);
    const image = mirroredPiece(type);
    expect(mirroredPiece(type)).toBe(image);
    for (const name of ['position', 'normal', 'uv'])
      expect(image.getAttribute(name)).toBe(whole.getAttribute(name));
    const drawn = whole.index?.count ?? whole.getAttribute('position').count;
    expect(image.index!.count).toBeGreaterThan(0);
    expect(image.index!.count).toBeLessThan(0.65 * drawn);
  });

  it('holds only triangles that reach into the lower part, none of them collapsed', () => {
    const whole = wholePiece(PieceType.Rook);
    const cut = topOf(whole) * MIRRORED_SHARE;
    const { index } = coarseLower(whole, MIRRORED_SHARE);
    const p = whole.getAttribute('position');
    for (let t = 0; t < index!.count; t += 3) {
      const [a, b, c] = [index!.getX(t), index!.getX(t + 1), index!.getX(t + 2)];
      expect(new Set([a, b, c]).size).toBe(3);
      // (a cell's width to spare: its vertices are gathered into one)
      expect(Math.min(p.getY(a), p.getY(b), p.getY(c))).toBeLessThan(cut + 0.04);
    }
  });
});
