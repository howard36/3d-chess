import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  Box3,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  Group,
  Line,
  LineBasicMaterial,
  Mesh,
  PerspectiveCamera,
  Points,
  PointsMaterial,
  ShaderMaterial,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  Texture,
  Vector3,
} from 'three';
import type { Object3D } from 'three';
import {
  cullOutside,
  damage,
  damageState,
  forgetDamage,
  MAX_PASSES,
  passes,
  restoreCulled,
} from './damage';
import type { Rect } from './damage';

// A frame at rest redraws only the screen rect of what changed since the
// last frame: where a changed object was and where it is.

const W = 800;
const H = 600;

const camera = () => {
  const c = new PerspectiveCamera(36, W / H, 0.1, 1000);
  c.position.set(0, 0, 10);
  c.lookAt(0, 0, 0);
  c.updateMatrixWorld();
  return c;
};

const box = (x: number, y = 0) => {
  const m = new Mesh(
    new BoxGeometry(1, 1, 1),
    new ShaderMaterial({
      uniforms: {
        uGlow: { value: 0 },
        uMap: { value: null },
        uAt: { value: new Vector3() },
        uTint: { value: new Color() },
      },
    }),
  );
  m.position.set(x, y, 0);
  return m;
};

/** A scene of three boxes, the first frame (drawn whole) already taken. */
const setUp = (cam = camera()) => {
  const root = new Group();
  const boxes = [box(-3), box(0), box(3)];
  root.add(...boxes);
  const state = damageState();
  const frame = (full = false, skip: ReadonlySet<Object3D> = new Set()) => {
    root.updateMatrixWorld(true);
    return damage(state, root, skip, cam, W, H, full);
  };
  expect(frame()).toBe('full');
  return { root, boxes, cam, state, frame };
};

const contains = (outer: Rect, inner: Rect) =>
  outer.x <= inner.x &&
  outer.y <= inner.y &&
  outer.x + outer.w >= inner.x + inner.w &&
  outer.y + outer.h >= inner.y + inner.h;

/** Where a box alone covers the screen, as the damage of a frame that only adds it. */
const rectOf = (x: number, y = 0, cam = camera()) => {
  const { root, frame } = setUp(cam);
  const extra = box(x, y);
  root.add(extra);
  return frame() as Rect;
};

describe('damage', () => {
  it('draws nothing when nothing changed', () => {
    const { frame } = setUp();
    expect(frame()).toBeNull();
    expect(frame()).toBeNull();
  });

  it('draws whole the first frame, a frame asked whole, and after a lost context', () => {
    const { frame, state } = setUp();
    expect(frame(true)).toBe('full');
    expect(frame()).toBeNull();
    forgetDamage(state);
    expect(frame()).toBe('full');
  });

  it('covers a moved object where it was and where it is, and nothing else', () => {
    const { boxes, frame } = setUp();
    boxes[2].position.x = 2.5;
    const r = frame() as Rect;
    expect(contains(r, rectOf(3))).toBe(true);
    expect(contains(r, rectOf(2.5))).toBe(true);
    // The other boxes are left as they are
    const middle = rectOf(0);
    expect(r.x).toBeGreaterThanOrEqual(middle.x + middle.w);
    expect(r.w * r.h).toBeLessThan(W * H * 0.1);
    expect(frame()).toBeNull();
    // Up and down as well as across
    boxes[2].position.y = 1.5;
    const up = frame() as Rect;
    expect(contains(up, rectOf(2.5))).toBe(true);
    expect(contains(up, rectOf(2.5, 1.5))).toBe(true);
  });

  it('takes every rect anew on a frame drawn whole (the camera may have moved)', () => {
    const cam = camera();
    const { boxes, frame } = setUp(cam);
    cam.position.set(4, 3, 9);
    cam.lookAt(0, 0, 0);
    cam.updateMatrixWorld();
    expect(frame(true)).toBe('full');
    boxes[2].position.x = 2.5;
    const r = frame() as Rect;
    // Where it was, seen from where the camera is now
    expect(contains(r, rectOf(3, 0, cam))).toBe(true);
    expect(contains(r, rectOf(2.5, 0, cam))).toBe(true);
  });

  it('sees a uniform, a texture and a material change', () => {
    const { boxes, frame } = setUp();
    const material = boxes[0].material as ShaderMaterial;
    material.uniforms.uGlow.value = 0.5;
    expect(contains(frame() as Rect, rectOf(-3))).toBe(true);
    const texture = new Texture();
    material.uniforms.uMap.value = texture;
    expect(frame()).not.toBeNull();
    expect(frame()).toBeNull();
    texture.needsUpdate = true;
    expect(frame()).not.toBeNull();
    // A vector's every part, a colour, the draw order
    (material.uniforms.uAt.value as Vector3).z = 1;
    expect(frame()).not.toBeNull();
    (material.uniforms.uTint.value as Color).setRGB(0, 0, 1);
    expect(frame()).not.toBeNull();
    boxes[0].renderOrder = 5;
    expect(frame()).not.toBeNull();
    expect(frame()).toBeNull();
    material.transparent = true;
    expect(frame()).not.toBeNull();
    boxes[0].material = new ShaderMaterial();
    expect(frame()).not.toBeNull();
    expect(frame()).toBeNull();
  });

  it('sees positions changed in place and a draw range', () => {
    const { boxes, frame } = setUp();
    const position = boxes[1].geometry.attributes.position as BufferAttribute;
    position.setX(0, 2);
    position.needsUpdate = true;
    const r = frame() as Rect;
    // The new bounds reach out to x = 2
    expect(contains(r, rectOf(1.5))).toBe(true);
    boxes[1].geometry.setDrawRange(0, 6);
    expect(frame()).not.toBeNull();
  });

  it('covers an object hidden, removed or added, and skips what it is told to', () => {
    const { root, boxes, frame } = setUp();
    boxes[0].visible = false;
    expect(contains(frame() as Rect, rectOf(-3))).toBe(true);
    root.remove(boxes[1]);
    expect(contains(frame() as Rect, rectOf(0))).toBe(true);
    const skipped = box(1.5);
    root.add(skipped);
    expect(frame(false, new Set([skipped]))).toBeNull();
    (boxes[2].material as ShaderMaterial).visible = false;
    expect(contains(frame() as Rect, rectOf(3))).toBe(true);
  });

  it('draws whole when a changed object reaches behind the camera', () => {
    const { boxes, frame } = setUp();
    boxes[1].position.z = 10;
    expect(frame()).toBe('full');
    // ...and when it leaves from there
    boxes[1].position.z = 0;
    expect(frame()).toBe('full');
    expect(frame()).toBeNull();
  });

  it('bounds a sprite by its scale about its centre, and points by their size', () => {
    const { root, frame } = setUp();
    const sprite = new Sprite(new SpriteMaterial());
    sprite.position.set(0, 2, 0);
    sprite.scale.set(1, 1, 1);
    root.add(sprite);
    const small = frame() as Rect;
    sprite.scale.set(2, 2, 1);
    const large = frame() as Rect;
    expect(contains(large, small)).toBe(true);
    expect(large.w).toBeGreaterThan(small.w * 1.5);
    // At 10 units, a unit is about H / (2 tan 18°) / 10 px
    const unit = H / (2 * Math.tan((18 * Math.PI) / 180)) / 10;
    expect(large.w).toBeGreaterThanOrEqual(2 * unit);
    // Off its centre, it reaches farther that way
    sprite.center.set(0, 0.5);
    const shifted = frame() as Rect;
    expect(shifted.x + shifted.w).toBeGreaterThan(large.x + large.w + unit / 2);

    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(new Float32Array([0, -2, 0]), 3));
    const points = new Points(geometry, new PointsMaterial({ size: 0.5 }));
    root.add(points);
    const r = frame() as Rect;
    const at = new Vector3(0, -2, 0).project(camera());
    const y = (at.y * 0.5 + 0.5) * H;
    // gl_PointSize = size * (H / 2) / depth, half of it each side
    expect(r.y).toBeLessThanOrEqual(y - (0.5 * H * 0.5) / 10 / 2);
    expect(r.y + r.h).toBeGreaterThanOrEqual(y + (0.5 * H * 0.5) / 10 / 2);
  });

  it('walks every kind of object three.js draws', () => {
    // The kinds three.js's projectObject lists for drawing, at the installed
    // version: a new kind there would be drawn but never looked at here
    const source = readFileSync(
      join(process.cwd(), 'node_modules/three/src/renderers/WebGLRenderer.js'),
      'utf8',
    );
    const start = source.indexOf('function projectObject(');
    const body = source.slice(start, source.indexOf('function renderScene(', start));
    // (the sprites' branch, and the meshes', lines' and points', its groups' push among them)
    expect(body).toContain('} else if ( object.isSprite ) {');
    expect(body).toContain('} else if ( object.isMesh || object.isLine || object.isPoints ) {');
    expect(body.match(/currentRenderList\.push\(/g)).toHaveLength(3);
    // ...and a line is walked like the rest
    const { root, frame } = setUp();
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(new Float32Array([0, 2, 0, 1, 2, 0]), 3));
    root.add(new Line(geometry, new LineBasicMaterial()));
    expect(frame()).not.toBeNull();
  });

  it('bounds an object by the part its damageBox says it draws in', () => {
    // (the last move's shimmer lights a few pulses of a long line: markers.tsx;
    // a box off the origin, so a part read in the scene's space misses it)
    const { boxes, frame } = setUp();
    const glow = () => ((boxes[2].material as ShaderMaterial).uniforms.uGlow.value += 1);
    glow();
    const whole = frame() as Rect;
    boxes[2].userData.damageBox = (out: Box3) =>
      out.set(new Vector3(-0.5, 0.25, -0.5), new Vector3(0.5, 0.5, 0.5));
    glow();
    frame();
    glow();
    const lit = frame() as Rect;
    expect(contains(whole, lit)).toBe(true);
    expect(lit.h).toBeLessThan(whole.h / 2);
    // Lighting nothing, it draws nothing
    boxes[2].userData.damageBox = () => null;
    glow();
    expect(frame()).toEqual(lit);
    glow();
    expect(frame()).toBeNull();
  });

  it('hides for one frame the objects wholly outside its rect, and shows them again', () => {
    const { boxes, frame, state } = setUp();
    boxes[2].position.x = 2.5;
    const r = frame() as Rect;
    cullOutside(state, r);
    expect(boxes.map((b) => b.visible)).toEqual([false, false, true]);
    restoreCulled(state);
    expect(boxes.map((b) => b.visible)).toEqual([true, true, true]);
    // An object with children stays, whatever its own place
    boxes[0].add(box(2.5));
    frame();
    cullOutside(state, r);
    expect(boxes[0].visible).toBe(true);
    restoreCulled(state);
  });
});

// A frame at rest is drawn in a few rects, a pass each, each pass leaving out
// what lies wholly outside its rect: scattered changes no longer draw every
// piece between them (the player's move and a pick, DR2).
describe('passes', () => {
  /** The vertices a frame drawn in `rects` hands the GPU, as the pacer draws it. */
  const drawn = (state: ReturnType<typeof damageState>, root: Group, rects: Rect[]) => {
    let n = 0;
    for (const r of rects) {
      cullOutside(state, r);
      root.traverseVisible((o) => {
        const g = (o as Mesh).geometry;
        if (g) n += g.index ? g.index.count : g.attributes.position.count;
      });
      restoreCulled(state);
    }
    return n;
  };
  const glow = (m: Mesh) => ((m.material as ShaderMaterial).uniforms.uGlow.value += 1);

  /** Boxes at `at`, and a heavy sphere (a piece's worth of vertices) at the centre. */
  const scene = (at: [number, number][], heavy = true) => {
    const root = new Group();
    const boxes = at.map(([x, y]) => box(x, y));
    root.add(...boxes);
    if (heavy) {
      const piece = new Mesh(new SphereGeometry(0.4, 96, 64), new ShaderMaterial());
      root.add(piece);
    }
    const state = damageState();
    const cam = camera();
    const frame = () => {
      root.updateMatrixWorld(true);
      return damage(state, root, new Set(), cam, W, H, false);
    };
    expect(frame()).toBe('full');
    return { root, boxes, state, frame };
  };

  it('draws two changes far apart as two rects, leaving out the heavy piece between them', () => {
    const { root, boxes, state, frame } = scene([
      [-3, 0],
      [3, 0],
    ]);
    boxes.forEach(glow);
    const union = frame() as Rect;
    const rects = passes(state, union);
    expect(rects).toHaveLength(2);
    for (const part of state.parts) expect(rects.some((r) => contains(r, part))).toBe(true);
    // The count that guards the win: the sphere is drawn in no pass
    expect(drawn(state, root, rects)).toBe(2 * 36);
    expect(drawn(state, root, [union])).toBeGreaterThan(30000);
  });

  it('keeps one rect when that draws fewer vertices, and merges what overlaps', () => {
    // Light boxes only: a pass costs more than the box between them it would
    // leave out
    const light = scene(
      [
        [-3, 0],
        [0, 0],
        [3, 0],
      ],
      false,
    );
    glow(light.boxes[0]);
    glow(light.boxes[2]);
    const union = light.frame() as Rect;
    expect(passes(light.state, union)).toEqual([union]);
    // A box moved a little: where it was and where it is, one rect
    const near = scene([
      [-3, 0],
      [3, 0],
    ]);
    near.boxes[1].position.x = 2.9;
    const moved = near.frame() as Rect;
    expect(near.state.parts.length).toBeGreaterThan(1);
    expect(passes(near.state, moved)).toEqual([moved]);
  });

  it(`merges scattered changes down to at most ${MAX_PASSES} rects that cover them all`, () => {
    const at: [number, number][] = [
      [-3.5, 2.5],
      [0, 2.5],
      [3.5, 2.5],
      [-3.5, -2.5],
      [0, -2.5],
      [3.5, -2.5],
    ];
    const { root, boxes, state, frame } = scene(at);
    boxes.forEach(glow);
    const union = frame() as Rect;
    const rects = passes(state, union);
    expect(rects.length).toBeGreaterThan(1);
    expect(rects.length).toBeLessThanOrEqual(MAX_PASSES);
    for (const part of state.parts) expect(rects.some((r) => contains(r, part))).toBe(true);
    expect(drawn(state, root, rects)).toBeLessThan(drawn(state, root, [union]));
  });

  it('hands over one rect, not two alike, for an object changed where it stands', () => {
    // The pointer coming onto the tower changes a uniform of every piece in
    // each of its frames, and merging takes about the cube of the rects' number
    const at = Array.from({ length: 40 }, (_, i): [number, number] => [
      (i % 8) * 0.9 - 3.15,
      Math.floor(i / 8) - 2,
    ]);
    const { boxes, state, frame } = scene(at);
    boxes.forEach(glow);
    const union = frame() as Rect;
    expect(state.parts).toHaveLength(40);
    // The same passes as from two apiece
    const rects = passes(state, union);
    state.parts = state.parts.flatMap((r) => [r, { ...r }]);
    expect(passes(state, union)).toEqual(rects);
    // One that moved is still redrawn where it was and where it is
    boxes[0].position.x -= 0.2;
    frame();
    expect(state.parts).toHaveLength(2);
  });

  it('draws the rects a frame before left undrawn as passes of their own', () => {
    const { root, boxes, state, frame } = scene([
      [-3, 0],
      [3, 0],
    ]);
    expect(frame()).toBeNull();
    expect(passes(state, null)).toEqual([]);
    const left = state.seen.get(boxes[1])!.rect!;
    expect(passes(state, null, [left])).toEqual([left]);
    glow(boxes[0]);
    const rects = passes(state, frame() as Rect, [left]);
    expect(rects).toHaveLength(2);
    expect(rects.some((r) => contains(r, left))).toBe(true);
    expect(drawn(state, root, rects)).toBe(2 * 36);
  });
});
