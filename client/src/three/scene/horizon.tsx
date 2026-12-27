import { useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import {
  AddEquation,
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  CustomBlending,
  DataTexture,
  DoubleSide,
  LinearFilter,
  ShaderMaterial,
  OneFactor,
  PlaneGeometry,
  RedFormat,
  RepeatWrapping,
  OneMinusSrcAlphaFactor,
} from 'three';
import { dimNow } from './gardenDetail';
import type { GardenDetailProps } from './gardenDetail';
import { noRaycast } from '../noRaycast';
import { useDisposeOnUnmount } from './dispose';
import { SHADE_AT_VERTEX, shadeUniforms } from './mask';
import { FRAME, GROUND_Y, HORIZON, LEVEL_COLORS, PALETTE } from './palette';
import { BLACK_LOOK, RANGES, skylineOf, WHITE_LOOK } from './horizonSkyline';
import type { Range } from './horizonSkyline';
import { gardenBoost, neonMaterial } from './stage';
import { neonStrokes } from './neonStrokes';
import type { NeonStroke, V3 } from './neonStrokes';
import { rng } from './textures';
import { addNoise } from './courtPaving';
import { towerLight } from './towerLight';
import { RUIN_WINDOW, ruinsGeometry } from './horizonRuins';
import { MOON_GLOW, MOON_WAY } from './skyColor';
import { Lighthouse } from './horizonEvents';

// The horizon and the far ground beyond the colossal board.
//
// The plain runs on to the end of the world: past the board it thickens
// into the night's own haze (the veil, drawn in the ground's own shader:
// horizonGround.ts), so it meets the sky at a level horizon with no edge or
// corner from any side. Two ranges of low hills stand far off on it,
// near-black against the haze and given back faintly by the polished stone;
// their skylines hide chess pieces worn into rock (horizonSkyline.ts), one
// or two on each seat's side of the world. On white's side a far tower, a
// rook's, keeps one tiny window lit, the only warm light in the world, and
// it goes dark when a game is won. Banks of mist lie on the far plain
// between the board and the hills, and at the hills' feet a few far lights
// burn, and on black's side stands another game's tower, five
// level-coloured plates, too far to be more than five lines stacked into a
// square. Once in a long while a lighthouse's beam sweeps through the haze
// (horizonEvents.tsx).
//
// All of it is the garden's (backdropCache.tsx): ShaderMaterials in the
// opaque list, writing no depth, drawn after the ground and never with
// normal blending: the hills and the tower multiply what is behind them (so
// they hide the stars), the mist and the lights add, and the other tower's
// tubes take the brighter, as the sculptures' do. All of it sinks into the
// tower's shade, the dark things by fading to no effect. The veil and the
// sky do not turn; everything standing on the plain turns with the board
// for Black, so each seat looks out over its opponent's side of the world.

const DEG = Math.PI / 180;

/** Draw order, after the ground (-900) and the stars, before the sculptures. */
const ORDER = {
  farHills: -894,
  nearHills: -893,
  farMist: -892.5,
  ruins: -892,
  otherTower: -891.5,
  mist: -891,
  lights: -890,
  haze: -889,
} as const;

/** A colour as the display's values (a multiplier applied to what the canvas holds). */
const displayColor = (hex: string) => new Color(hex).convertLinearToSRGB();

/** Over what is already drawn, its colour already times its cover: src + dst × (1 - its alpha). */
const over = {
  blending: CustomBlending,
  blendEquation: AddEquation,
  blendSrc: OneFactor,
  blendDst: OneMinusSrcAlphaFactor,
} as const;

/** The lobby's quieting of the garden, as a uniform kept up to date each frame. */
const useDim = (dim: GardenDetailProps['dim']) => {
  const uniform = useMemo(() => ({ value: 1 }), []);
  useFrame(() => {
    uniform.value = dimNow(dim);
  });
  return uniform;
};

// The veil, the plain thickening into the night, is drawn in the ground's
// own shader (stage.tsx, VEIL_VERTEX_GLSL in horizonGround.ts): one pass over the
// plain, not two.

// --- The far hills -------------------------------------------------------------------

/**
 * A range as a band round the horizon: its foot on the ground, its top on
 * the skyline; then the same again, marked (aMirror) to be drawn as the
 * polished stone gives it back, in the same draw (both multiply what is
 * behind them, which comes out the same in either order).
 */
const rangeGeometry = (range: Range) => {
  const { azimuth, columns } = skylineOf(range);
  const pos: number[] = [];
  const crest: number[] = [];
  const index: number[] = [];
  const at = (a: number, y: number, top: number) => {
    pos.push(Math.sin(a) * range.radius, y, Math.cos(a) * range.radius);
    crest.push(top, a);
    return pos.length / 3 - 1;
  };
  const quad = (a0: number, lo0: number, hi0: number, a1: number, lo1: number, hi1: number) => {
    const p = at(a0, lo0, hi0);
    const q = at(a0, hi0, hi0);
    const r = at(a1, lo1, hi1);
    const s = at(a1, hi1, hi1);
    index.push(p, r, q, q, r, s);
  };
  for (let k = 0; k + 1 < azimuth.length; k++) {
    const [a0, a1] = [azimuth[k], azimuth[k + 1]];
    const [c0, c1] = [columns[k], columns[k + 1]];
    // Each run of rock joined to the next column's, or, where the next has
    // a different number of runs (a crag's arm begins), held flat across
    // this one narrow step
    const same = c0.length === c1.length;
    for (let j = 0; j + 1 < c0.length; j += 2)
      quad(a0, c0[j], c0[j + 1], a1, same ? c1[j] : c0[j], same ? c1[j + 1] : c0[j + 1]);
  }
  const g = withReflection(pos, index);
  g.setAttribute('aCrest', new BufferAttribute(new Float32Array([...crest, ...crest]), 2));
  return g;
};

/** A drawing's corners and triangles, then again marked as its reflection (aMirror). */
const withReflection = (pos: number[], index: number[]) => {
  const n = pos.length / 3;
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array([...pos, ...pos]), 3));
  const mirror = new Float32Array(2 * n);
  mirror.fill(1, n);
  g.setAttribute('aMirror', new BufferAttribute(mirror, 1));
  g.setIndex([...index, ...index.map((i) => i + n)]);
  return g;
};

const hillVertex = /* glsl */ `
  uniform float uGround;
  attribute float aMirror;
  // The height of the ridge over this column, and its azimuth
  attribute vec2 aCrest;
  varying float vMirror;
  varying float vY;
  varying vec2 vCrest;
  varying float vUp;
  varying float vLit;
  varying float vGlow;
  ${MOON_GLOW}
  ${SHADE_AT_VERTEX}
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vY = w.y - uGround;
    vCrest = aCrest;
    // Given back by the polished stone: mirrored about the ground
    vMirror = aMirror;
    if (aMirror > 0.5) w.y = 2.0 * uGround - w.y;
    vec3 ray = normalize(w.xyz - cameraPosition);
    vUp = ray.y;
    // How near the moon it stands: what its light rims
    vGlow = moonGlow(ray);
    gl_Position = projectionMatrix * viewMatrix * w;
    // The tower's shade per vertex (a ridge's columns are 0.4° apart)
    vLit = 1.0 - 0.8 * airShadeOfClip(gl_Position);
  }`;

const hillFragment = /* glsl */ `
  uniform vec3 uBody;
  uniform vec3 uMoonlight;
  uniform float uFoot;
  uniform float uSpurs;
  uniform float uDim;
  varying float vMirror;
  varying float vY;
  varying vec2 vCrest;
  varying float vUp;
  varying float vLit;
  varying float vGlow;
  void main() {
    // Mist lies at their feet: the foot fades to no shadow at all
    float amount = smoothstep(0.0, uFoot, vY);
    if (vMirror > 0.5) {
      // The reflection: fainter, fading down into the stone
      amount *= 0.2 * (1.0 - 0.6 * smoothstep(0.0, 18.0, vY));
    } else {
      // Seen from above, against the far plain's haze, they are haze
      // themselves, half gone; against the sky, dark
      amount *= mix(0.5, 1.0, smoothstep(-0.035, 0.0, vUp));
    }
    amount *= vLit * mix(0.5, 1.0, uDim);
    // The moon along the ridge, and down the flanks of the spurs that run
    // out from it, slanting away and fading into the hill's own dark
    float down = max(vCrest.x - vY, 0.0);
    float run = vCrest.y * uSpurs;
    float spur = sin(run + down * 0.55 + 1.6 * sin(run * 0.37)) * sin(run * 0.61 - down * 0.24 + 2.0);
    float form = smoothstep(-0.1, 0.9, spur) * exp(-down * 0.2) * smoothstep(0.0, 1.2, down);
    float rim = exp(-down * 1.7);
    vec3 rock = uBody + uMoonlight * (rim * (0.22 + 0.8 * vGlow) + form * (0.07 + 0.2 * vGlow));
    // The display's own values, their share of what is behind (premultiplied)
    gl_FragColor = vec4(rock * amount, amount * 0.88);
  }`;

const hillMaterial = (body: string, foot: number, spurs: number, dim: { value: number }) =>
  new ShaderMaterial({
    depthWrite: false,
    side: DoubleSide,
    ...over,
    uniforms: {
      ...shadeUniforms(),
      uBody: { value: displayColor(body) },
      uMoonlight: { value: displayColor(HORIZON.moonlit) },
      uFoot: { value: foot },
      // Whole waves round the horizon, so they close up behind
      uSpurs: { value: spurs },
      uGround: { value: GROUND_Y },
      uDim: dim,
    },
    vertexShader: hillVertex,
    fragmentShader: hillFragment,
  });

const Hills = ({ dim }: { dim: { value: number } }) => {
  const parts = useMemo(() => {
    const [far, near] = RANGES.map(rangeGeometry);
    return {
      far,
      near,
      farMaterial: hillMaterial(HORIZON.hillFar, 7, 100, dim),
      nearMaterial: hillMaterial(HORIZON.hillNear, 3, 100, dim),
    };
  }, [dim]);
  useDisposeOnUnmount(parts);
  const mesh = (name: string, g: BufferGeometry, m: ShaderMaterial, order: number) => (
    <mesh
      name={name}
      geometry={g}
      material={m}
      position={[0, GROUND_Y, 0]}
      renderOrder={order}
      frustumCulled={false}
      raycast={noRaycast}
    />
  );
  return (
    <group name="horizon-hills">
      {mesh('far-hills', parts.far, parts.farMaterial, ORDER.farHills)}
      {mesh('near-hills', parts.near, parts.nearMaterial, ORDER.nearHills)}
    </group>
  );
};

// --- The ruined arcade ---------------------------------------------------------------

const ruinVertex = /* glsl */ `
  uniform float uGround;
  attribute float aMirror;
  varying float vMirror;
  varying float vY;
  varying float vMoon;
  varying float vLit;
  ${MOON_WAY}
  ${SHADE_AT_VERTEX}
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vec3 n = mat3(modelMatrix) * normal;
    vY = w.y - uGround;
    vMirror = aMirror;
    // The moon on what faces it: the most on a pier's side turned to it, less
    // on the weathered fronts across the plain from it, some on every top
    float fronts = max(-dot(n.xz, normalize(w.xz)), 0.0);
    vMoon = max(dot(n.xz, MOON_WAY), 0.0) * mix(0.5, 0.24, fronts) + max(n.y, 0.0) * 0.6 
      + fronts * (0.05 + 0.1 * (1.0 - max(dot(normalize(w.xz), MOON_WAY), 0.0)));
    if (aMirror > 0.5) w.y = 2.0 * uGround - w.y;
    gl_Position = projectionMatrix * viewMatrix * w;
    vLit = 1.0 - 0.8 * airShadeOfClip(gl_Position);
  }`;

const ruinFragment = /* glsl */ `
  uniform vec3 uBody;
  uniform vec3 uMoonlight;
  uniform float uDim;
  varying float vMirror;
  varying float vY;
  varying float vMoon;
  varying float vLit;
  void main() {
    // Mist lies at its foot, and takes it by degrees; its twin in the wet
    // plain takes up from there, fading with its depth
    float amount = vMirror > 0.5
      ? 0.4 * exp(-vY / 2.4)
      : smoothstep(-2.2, 2.6, vY);
    amount *= vLit * mix(0.12, 1.0, uDim);
    float worn = 0.9 + 0.1 * sin(vY * 7.5);
    vec3 stone = uBody + uMoonlight * (vMoon * worn * (0.35 + 0.65 * smoothstep(0.5, 6.5, vY)));
    // The display's own values, its share of what is behind it (premultiplied)
    gl_FragColor = vec4(stone * amount, amount * 0.9);
  }`;

/** The ruined arcade between the giants and the hills (horizonRuins.ts), one draw. */
const Ruins = ({ dim }: { dim: { value: number } }) => {
  const parts = useMemo(
    () => ({
      geometry: ruinsGeometry(),
      material: new ShaderMaterial({
        depthWrite: false,
        side: DoubleSide,
        ...over,
        uniforms: {
          ...shadeUniforms(),
          uGround: { value: GROUND_Y },
          uBody: { value: displayColor(HORIZON.ruin) },
          uMoonlight: { value: displayColor(HORIZON.moonlit) },
          uDim: dim,
        },
        vertexShader: ruinVertex,
        fragmentShader: ruinFragment,
      }),
    }),
    [dim],
  );
  useDisposeOnUnmount(parts);
  return (
    <mesh
      name="horizon-ruins"
      geometry={parts.geometry}
      material={parts.material}
      position={[0, GROUND_Y, 0]}
      renderOrder={ORDER.ruins}
      frustumCulled={false}
      raycast={noRaycast}
    />
  );
};

// --- Points of light (the window, the far lights) ---------------------------------

const lightVertex = /* glsl */ `
  uniform float uDpr;
  uniform float uGround;
  attribute float aSize;
  attribute float aBright;
  attribute float aMirror;
  attribute vec3 aColor;
  varying float vBright;
  varying vec3 vColor;
  ${SHADE_AT_VERTEX}
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    // A light's twin in the polished stone, fainter
    if (aMirror > 0.5) w.y = 2.0 * uGround - w.y;
    vColor = aColor;
    gl_Position = projectionMatrix * viewMatrix * w;
    gl_PointSize = aSize * uDpr;
    // A point is a few pixels: its shade at its centre
    vBright = aBright * (1.0 - shadeOfClip(gl_Position));
  }`;

const lightFragment = /* glsl */ `
  uniform float uLight;
  uniform float uDim;
  varying float vBright;
  varying vec3 vColor;
  void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    // Nothing at all by its sprite's edge, so a wide faint one has none
    float d = dot(p, p);
    float a = exp(-d * 2.4) * max(1.0 - d, 0.0) * vBright * uLight * uDim;
    if (a < 0.002) discard;
    gl_FragColor = vec4(vColor * a, 1.0);
    #include <colorspace_fragment>
  }`;

interface Light {
  at: [number, number, number];
  size: number;
  bright: number;
  color: string;
}

/** Points with their twins in the stone (at `mirror` of their brightness). */
const lightGeometry = (lights: Light[], mirror: number) => {
  const pos: number[] = [];
  const size: number[] = [];
  const bright: number[] = [];
  const mirrored: number[] = [];
  const color: number[] = [];
  const c = new Color();
  for (const twin of [0, 1])
    for (const l of lights) {
      pos.push(l.at[0], l.at[1], l.at[2]);
      size.push(l.size);
      bright.push(twin ? l.bright * mirror : l.bright);
      mirrored.push(twin);
      c.set(l.color);
      color.push(c.r, c.g, c.b);
    }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('aSize', new BufferAttribute(new Float32Array(size), 1));
  g.setAttribute('aBright', new BufferAttribute(new Float32Array(bright), 1));
  g.setAttribute('aMirror', new BufferAttribute(new Float32Array(mirrored), 1));
  g.setAttribute('aColor', new BufferAttribute(new Float32Array(color), 3));
  return g;
};

const lightMaterial = (dim: { value: number }) =>
  new ShaderMaterial({
    depthWrite: false,
    blending: AdditiveBlending,
    uniforms: {
      ...shadeUniforms(),
      uDpr: { value: 1 },
      uGround: { value: GROUND_Y },
      uLight: { value: 1 },
      uDim: dim,
    },
    vertexShader: lightVertex,
    fragmentShader: lightFragment,
  });

/** A point on the plain at an azimuth (degrees), a distance and a height above the ground. */
const onPlain = (azimuth: number, radius: number, up: number): [number, number, number] => [
  Math.sin(azimuth * DEG) * radius,
  GROUND_Y + up,
  Math.cos(azimuth * DEG) * radius,
];

/** The one lit window, high in the arcade's square tower (horizonRuins.ts). */
const FarWindow = ({ dim }: { dim: { value: number } }) => {
  const dpr = useThree((s) => s.viewport.dpr);
  const parts = useMemo(() => {
    const lamp = onPlain(RUIN_WINDOW.azimuth, RUIN_WINDOW.radius, RUIN_WINDOW.y);
    return {
      window: lightGeometry([{ at: lamp, size: 3.4, bright: 0.7, color: HORIZON.window }], 0),
      windowMaterial: lightMaterial(dim),
    };
  }, [dim]);
  useDisposeOnUnmount(parts);
  parts.windowMaterial.uniforms.uDpr.value = dpr;
  // Someone was watching: the window goes dark when a game is won (the
  // mate's flourish, on frames already being drawn), for as long as this
  // garden stands
  const lit = useRef(true);
  useFrame(() => {
    if (lit.current && gardenBoost.value > 0.3) {
      lit.current = false;
      parts.windowMaterial.uniforms.uLight.value = 0;
    }
  });
  return (
    <group name="horizon-tower">
      <points
        geometry={parts.window}
        material={parts.windowMaterial}
        renderOrder={ORDER.lights}
        frustumCulled={false}
        raycast={noRaycast}
      />
    </group>
  );
};

// --- The other tower ---------------------------------------------------------------

/** Where the other tower burns: on black's side of the world, left of the tower in Black's view. */
const OTHER_TOWER_AT = { azimuth: BLACK_LOOK + 23, radius: 215 } as const;

/**
 * Its shape (world units): five square plates `side` across, floating in a
 * stack as tall as they are wide, the lowest `foot` above the ground; the
 * distance out from the plain's centre of the opening's camera, behind the
 * board (on White's side for White's seat, the horizon turned for Black's)
 * that it faces; the tubes' radius and light, and the reflection's.
 */
export const OTHER_TOWER = {
  side: 3.6,
  foot: 0.6,
  faces: 22,
  width: 0.07,
  intensity: 0.24,
  reflection: 0.3,
} as const;

/**
 * The other tower's tubes, one set per level (0-4, from A at the foot up):
 * five square plates floating with nothing holding them, as the game's own
 * levels do, each fixed in the world, facing the opening's camera, so from
 * the side, as it is always seen from so far and so low, it reads as the
 * game's tower does: five level-coloured lines stacked into a square. Each comes
 * again below the ground, upside down and fainter, as the polished stone
 * gives it back (fading with its depth).
 */
export const otherTowerStrokes = (): NeonStroke[][] => {
  const { side, foot, reflection } = OTHER_TOWER;
  const at = onPlain(OTHER_TOWER_AT.azimuth, OTHER_TOWER_AT.radius, 0);
  // Its own axes: across the view (r), and toward where the seats look
  // out from at the opening (f), so it shows them its front square-on
  const seat = onPlain(WHITE_LOOK, OTHER_TOWER.faces, 0);
  const f = [seat[0] - at[0], seat[2] - at[2]];
  const fl = Math.hypot(f[0], f[1]);
  const [fx, fz] = [f[0] / fl, f[1] / fl];
  const [rx, rz] = [fz, -fx];
  const point = (x: number, y: number, z: number): V3 => [rx * x + fx * z, y, rz * x + fz * z];
  const square = (half: number, y: number) =>
    [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ].map(([x, z]) => point(x * half, y, z * half));
  const h = side / 2;
  // Its light given back: fainter, and fading with the depth under the stone
  const below = (y: number) => reflection * Math.exp(-y / (side * 0.8));
  const twice = (points: V3[], closed: boolean, light: number): NeonStroke[] => [
    { at, points, closed, mode: 1, light },
    {
      at,
      points: points.map(([x, y, z]): V3 => [x, -y, z]),
      closed,
      mode: 1,
      light: points.map(([, y]) => light * below(y)),
    },
  ];
  // Evenly up a height equal to their width, A's at the foot, E's at the top
  return LEVEL_COLORS.map((_, i) =>
    twice(square(h, foot + (i / (LEVEL_COLORS.length - 1)) * side), true, 1),
  );
};

/** The other tower's colours, as its strokes come (each level's, from A). */
const otherTowerColors = () => {
  const grey = new Color(PALETTE.neon);
  return LEVEL_COLORS.map((hex) => new Color(hex).lerp(grey, 0.3));
};

/**
 * The other tower: another game's glass tower far off on black's side of
 * the plain, five floating plates drawn in the sculptures' tubes
 * (their program; each colour its own draw), joined by the brighter where
 * they meet, never summed, so its corners and its near and far edges, one
 * over the other from so far, are no brighter than a line.
 */
const OtherTower = ({ turn, dim }: { turn: number; dim: { value: number } }) => {
  const sign = useMemo(() => ({ value: 1 }), []);
  sign.value = turn < 0 ? -1 : 1;
  const { parts, sets } = useMemo(() => {
    const colors = otherTowerColors();
    const sets = otherTowerStrokes().map((strokes, i) => {
      const material = neonMaterial({
        width: OTHER_TOWER.width,
        // All core, no halo: from so far, a hairline (drawn about a pixel
        // wide, dimmer for its thinness, so it never breaks up)
        core: 1,
        halo: 0,
        intensity: OTHER_TOWER.intensity,
        mirror: false,
        fade: 0,
        turn: sign,
        dim,
      });
      // With the garden, in three.js's opaque list (backdropCache.tsx)
      material.transparent = false;
      material.uniforms.uColor.value = colors[i];
      return { geometry: neonStrokes(strokes), material };
    });
    const parts: Record<string, { dispose(): void }> = {};
    sets.forEach(({ geometry, material }, i) => {
      parts[`geometry${i}`] = geometry;
      parts[`material${i}`] = material;
    });
    return { parts, sets };
  }, [sign, dim]);
  useDisposeOnUnmount(parts);
  return (
    <group name="horizon-other-tower">
      {sets.map(({ geometry, material }, i) => (
        <mesh
          key={i}
          geometry={geometry}
          material={material}
          renderOrder={ORDER.otherTower}
          frustumCulled={false}
          raycast={noRaycast}
        />
      ))}
    </group>
  );
};

/**
 * The far lights: a few small clusters at the hills' feet, most a cool
 * starlight and a few warmer.
 */
const farLights = (): Light[] => {
  const random = rng(4417);
  const out: Light[] = [
    // The other tower's light in the mist round it: far off, more glow than lines
    {
      at: onPlain(OTHER_TOWER_AT.azimuth, OTHER_TOWER_AT.radius, OTHER_TOWER.side * 0.55),
      size: 64,
      bright: 0.01,
      color: HORIZON.otherTower,
    },
  ];
  const clusters = [
    { azimuth: WHITE_LOOK - 24, radius: 270, count: 5 },
    // In the narrow view of an upright phone, beside its line, under the HUD
    { azimuth: WHITE_LOOK - 5, radius: 255, count: 3 },
    { azimuth: BLACK_LOOK + 5, radius: 250, count: 3 },
    { azimuth: WHITE_LOOK + 30, radius: 285, count: 3 },
    { azimuth: BLACK_LOOK - 27, radius: 265, count: 4 },
    { azimuth: BLACK_LOOK + 62, radius: 280, count: 6 },
    { azimuth: WHITE_LOOK + 75, radius: 275, count: 4 },
    { azimuth: WHITE_LOOK - 95, radius: 260, count: 3 },
  ];
  for (const { azimuth, radius, count } of clusters)
    for (let i = 0; i < count; i++) {
      // Spread across the cluster's 3°, each light in its own column, so no
      // two (and their twins in the stone) stack into a dotted upright
      const slot = 3 / count;
      out.push({
        at: onPlain(
          azimuth + ((i + 0.5) / count - 0.5) * 3 + (random() - 0.5) * slot * 0.4,
          radius + (random() - 0.5) * 18,
          0.3 + random() * 1.4,
        ),
        size: 1.3 + random() * 0.6,
        bright: 0.12 + random() * 0.14,
        color: random() < 0.3 ? HORIZON.lightWarm : HORIZON.lightCool,
      });
    }
  return out;
};

const FarLights = ({ dim }: { dim: { value: number } }) => {
  const dpr = useThree((s) => s.viewport.dpr);
  const parts = useMemo(
    () => ({ geometry: lightGeometry(farLights(), 0.15), material: lightMaterial(dim) }),
    [dim],
  );
  useDisposeOnUnmount(parts);
  parts.material.uniforms.uDpr.value = dpr;
  return (
    <points
      name="horizon-lights"
      geometry={parts.geometry}
      material={parts.material}
      renderOrder={ORDER.lights}
      frustumCulled={false}
      raycast={noRaycast}
    />
  );
};

// --- Mist on the far plain ---------------------------------------------------------

/**
 * The banks: distance, the height their billows reach, their light, how many
 * times the billows' noise goes round the plain, and where in it each
 * starts. Low ones pool between the giants and in front of the ruined
 * arcade; tall ones stand behind it, before the hills: layers that slide
 * over one another as the view turns.
 */
const NEAR_BANKS = [
  { radius: 46, top: 3.4, light: 0.032, round: 9, seed: 0.13 },
  { radius: 84, top: 5.6, light: 0.03, round: 8, seed: 0.57 },
] as const;
const FAR_BANKS = [
  { radius: 160, top: 12, light: 0.034, round: 7, seed: 0.31 },
  { radius: 262, top: 22, light: 0.04, round: 6, seed: 0.79 },
] as const;
type Bank = (typeof NEAR_BANKS | typeof FAR_BANKS)[number];

/** Texels across the billows' noise. */
const BILLOW = 128;
let billows: DataTexture | null = null;
/** The banks' noise, closing up at its sides, worked out once for the page. */
const billowMap = (): DataTexture => {
  if (billows) return billows;
  const noise = new Float32Array(BILLOW * BILLOW);
  const random = rng(907);
  addNoise(noise, 4, 0.9, random);
  addNoise(noise, 9, 0.55, random);
  addNoise(noise, 21, 0.3, random);
  billows = new DataTexture(
    Uint8Array.from(noise, (n) => Math.min(Math.max((n * 0.75 + 0.5) * 255, 0), 255)),
    BILLOW,
    BILLOW,
    RedFormat,
  );
  billows.wrapS = RepeatWrapping;
  billows.wrapT = RepeatWrapping;
  billows.magFilter = LinearFilter;
  billows.minFilter = LinearFilter;
  billows.needsUpdate = true;
  return billows;
};

/**
 * An open cylinder round the axis for each bank, its foot on the ground
 * (y = 0), each vertex carrying where it lies in the noise (across, up) and
 * its share of the bank's height and light.
 */
const bankGeometry = (banks: readonly Bank[]) => {
  const segments = 96;
  const pos: number[] = [];
  const cloud: number[] = [];
  const layer: number[] = [];
  const index: number[] = [];
  for (const { radius, top, light, round, seed } of banks) {
    const base = pos.length / 3;
    for (let i = 0; i <= segments; i++) {
      const a = (i / segments) * Math.PI * 2;
      for (const up of [0, 1]) {
        pos.push(Math.sin(a) * radius, up * top, Math.cos(a) * radius);
        cloud.push((i / segments) * round, seed + up * 0.3);
        layer.push(up, light);
      }
    }
    for (let i = 0; i < segments; i++) {
      const a = base + i * 2;
      index.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('aCloud', new BufferAttribute(new Float32Array(cloud), 2));
  g.setAttribute('aLayer', new BufferAttribute(new Float32Array(layer), 2));
  g.setIndex(index);
  return g;
};

const bankVertex = /* glsl */ `
  uniform float uDim;
  attribute vec2 aCloud;
  attribute vec2 aLayer;
  varying vec2 vCloud;
  varying float vUp;
  varying float vLight;
  varying float vGlow;
  ${MOON_GLOW}
  ${SHADE_AT_VERTEX}
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vCloud = aCloud;
    vUp = aLayer.x;
    gl_Position = projectionMatrix * viewMatrix * w;
    // Into the tower's shade, and brighter toward the moon behind it
    vLight = aLayer.y * uDim * (1.0 - 0.86 * airShadeOfClip(gl_Position));
    vGlow = moonGlow(normalize(w.xyz - cameraPosition));
  }`;

const bankFragment = /* glsl */ `
  uniform vec3 uColor;
  uniform sampler2D uBillows;
  varying vec2 vCloud;
  varying float vUp;
  varying float vLight;
  varying float vGlow;
  void main() {
    // Broken into billows: how far under its own top this point lies, the
    // top as high as the noise there, and none at all where it runs out
    float n = texture2D(uBillows, vCloud).r;
    float under = n * 1.55 - 0.32 - vUp;
    float body = smoothstep(0.0, 0.34, under) * smoothstep(0.0, 0.5, vUp);
    // Its crest catches the moon behind it
    float crest = body * (1.0 - smoothstep(0.12, 0.5, under));
    float a = (body * (0.6 + 0.8 * vGlow) + crest * (0.8 + 1.5 * vGlow)) * vLight;
    if (a < 0.0008) discard;
    gl_FragColor = vec4(uColor * a, 1.0);
    #include <colorspace_fragment>
  }`;

const FarMist = ({ dim }: { dim: { value: number } }) => {
  const parts = useMemo(
    () => ({
      near: bankGeometry(NEAR_BANKS),
      far: bankGeometry(FAR_BANKS),
      material: new ShaderMaterial({
        depthWrite: false,
        side: DoubleSide,
        blending: AdditiveBlending,
        uniforms: {
          ...shadeUniforms(),
          uColor: { value: new Color(HORIZON.mist) },
          uBillows: { value: billowMap() },
          uDim: dim,
        },
        vertexShader: bankVertex,
        fragmentShader: bankFragment,
      }),
    }),
    [dim],
  );
  useDisposeOnUnmount(parts);
  return (
    <group name="horizon-mist" position={[0, GROUND_Y, 0]}>
      {(['far', 'near'] as const).map((which) => (
        <mesh
          key={which}
          geometry={parts[which]}
          material={parts.material}
          renderOrder={which === 'far' ? ORDER.farMist : ORDER.mist}
          frustumCulled={false}
          raycast={noRaycast}
        />
      ))}
    </group>
  );
};

// --- The haze behind the tower's top level -----------------------------------------

/** Half its width and height round the top level (world units), and its light. */
const HAZE = { across: 10, up: 4.6, light: 0.055 } as const;
/** The top level's light when it is built (towerLight.ts). */
const TOP_LIGHT = towerLight.value[14];

/**
 * A low, cool glow in the air right behind the tower's highest level, facing
 * the camera wherever it stands, so the pieces there stand out against it
 * and not against the tower's shade; less of it from low down, where they
 * stand against the sky, none from high above, where it would only pale the glass, and none until that level is built.
 */
const TowerHaze = ({ dim }: { dim: { value: number } }) => {
  const parts = useMemo(
    () => ({
      geometry: new PlaneGeometry(2, 2),
      material: new ShaderMaterial({
        depthWrite: false,
        blending: AdditiveBlending,
        uniforms: {
          uColor: { value: new Color(PALETTE.mist) },
          uLevelLight: towerLight,
          uDim: dim,
        },
        vertexShader: /* glsl */ `
          uniform vec3 uLevelLight[5];
          uniform float uDim;
          varying vec2 vAt;
          varying float vLight;
          void main() {
            vAt = position.xy;
            // Upright on screen, across the view, about the top level
            vec4 at = viewMatrix * vec4(0.0, ${(FRAME.levelY[4] + 0.75).toFixed(4)}, 0.0, 1.0);
            at.xy += position.xy * vec2(${HAZE.across.toFixed(1)}, ${HAZE.up.toFixed(1)});
            gl_Position = projectionMatrix * at;
            float down = viewMatrix[1][2];
            vLight = ${HAZE.light} * uDim * smoothstep(-0.05, 0.3, down) * (1.0 - smoothstep(0.42, 0.78, down))
              * clamp(uLevelLight[4].z / ${TOP_LIGHT.toFixed(5)}, 0.0, 1.0);
          }`,
        fragmentShader: /* glsl */ `
          uniform vec3 uColor;
          varying vec2 vAt;
          varying float vLight;
          void main() {
            float fall = max(1.0 - dot(vAt, vAt), 0.0);
            gl_FragColor = vec4(uColor * (fall * fall * fall * vLight), 1.0);
            #include <colorspace_fragment>
          }`,
      }),
    }),
    [dim],
  );
  useDisposeOnUnmount(parts);
  return (
    <mesh
      name="horizon-haze"
      geometry={parts.geometry}
      material={parts.material}
      renderOrder={ORDER.haze}
      frustumCulled={false}
      raycast={noRaycast}
    />
  );
};

/** The horizon and the far ground. */
export const Horizon = ({ turn, dim }: GardenDetailProps) => {
  const quiet = useDim(dim);
  return (
    <>
      <group name="horizon" rotation-y={turn < 0 ? Math.PI : 0}>
        <Hills dim={quiet} />
        <Ruins dim={quiet} />
        <FarWindow dim={quiet} />
        <FarMist dim={quiet} />
        <FarLights dim={quiet} />
        <OtherTower turn={turn} dim={quiet} />
      </group>
      <TowerHaze dim={quiet} />
      <Lighthouse dim={quiet} />
    </>
  );
};
