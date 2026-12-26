import { describe, expect, it } from 'vitest';
import { BufferGeometry, Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { PieceType } from '../../engine/pieces';
import { COARSE, glassUnder, MIRRORED, mirroredPiece, mirrorIn } from './grounding';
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
  it.each(Object.values(PieceType))('is the lower part of the %s, drawn with less', (type) => {
    const whole = wholePiece(type);
    const image = mirroredPiece(type);
    expect(mirroredPiece(type)).toBe(image);
    const drawn = whole.index?.count ?? whole.getAttribute('position').count;
    expect(image.index!.count).toBeGreaterThan(0);
    expect(image.index!.count).toBeLessThan(0.9 * drawn);
    expect(image.userData.top).toBeCloseTo(topOf(whole));
    // No triangle starts above where the image has faded out
    const p = image.getAttribute('position');
    const { index } = image;
    for (let t = 0; t < index!.count; t += 3) {
      const low = Math.min(...[0, 1, 2].map((k) => p.getY(index!.getX(t + k))));
      expect(low).toBeLessThanOrEqual(topOf(whole) * MIRRORED);
    }
  });

  it('opens no seam: every corner of a cell stands in one place', () => {
    const image = mirroredPiece(PieceType.King);
    const p = image.getAttribute('position');
    const cells = new Map<string, string>();
    for (let i = 0; i < p.count; i++) {
      const at = [p.getX(i), p.getY(i), p.getZ(i)];
      const cell = at.map((v) => Math.round(v / COARSE)).join();
      expect(cells.get(cell) ?? at.join()).toBe(at.join());
      cells.set(cell, at.join());
    }
    // ...and no triangle has collapsed to a line
    const { index } = image;
    for (let t = 0; t < index!.count; t += 3) {
      const at = [0, 1, 2].map((k) => {
        const i = index!.getX(t + k);
        return [p.getX(i), p.getY(i), p.getZ(i)].join();
      });
      expect(new Set(at).size).toBe(3);
    }
  });
});
