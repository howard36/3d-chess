import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Color, DoubleSide, DstAlphaFactor, PlaneGeometry } from 'three';
import type { Mesh } from 'three';
import type { IUniform } from 'three';
import { prefersReducedMotion } from '../motion';
import { noRaycast } from '../noRaycast';
import { mergeShells } from '../pieces/mesh';
import type { Vec3 } from '../types';
import { clamp01, easeOutCubic } from './ease';
import { ADDED, overlayMaterial } from './overlay';
import { PALETTE } from './palette';
import { useRetireOnUnmount } from './programs';

// The light round a king in check: the glass he stands on breaks into red
// light, a soft pool round his foot, and it rises behind him in a low glow,
// uneven as a flame is and drifting slowly, brightest at the glass and gone
// under his head. The held piece's column (selection.tsx) in the check's
// colour and mood: one language of light for everything the board marks. It
// comes in with the check's strike (as strongly as the check pulse), and at
// mate it sinks back into the glass as the king falls.
//
// It is drawn on two quads through his axis, one flat on the glass and one
// upright, turned to the camera: he hides what is behind him, so none of it
// lies over his stone, and it fades to nothing before either quad ends. It
// keeps within the king's own square, clear of the squares his escape moves
// are marked on.

/** How far out the light reaches (a square is 1 across). */
const REACH = 0.47;
/** How high it rises. */
const HEIGHT = 0.68;
/** How long the check's strike lasts (markers.tsx). */
const STRIKE_S = 0.95;
/** How long the light takes to rise out of the glass. */
const ENTER_S = 0.8;
/** How long it takes to sink back at mate. */
const SETTLE_S = 0.7;

type Uniforms = Record<string, IUniform>;

/**
 * The clock it runs on: time since the check arrived (held still
 * while settled or under reduced motion), how far it has come in (eased
 * over ENTER_S), the strike's flare, and how far it has settled at
 * mate. Requests frames while anything moves.
 */
const useLife = (mated: boolean, strength: number) => {
  const invalidate = useThree((s) => s.invalidate);
  const u = useMemo<Uniforms>(
    () => ({
      uTime: { value: 0 },
      uEnter: { value: 0 },
      uSettle: { value: 0 },
      uFlare: { value: 0 },
    }),
    [],
  );
  const since = useRef(0);
  const still = prefersReducedMotion();
  useEffect(() => invalidate(), [mated, strength, invalidate]);
  useFrame((_, delta) => {
    const dt = Math.min(delta, 1 / 20);
    since.current += dt;
    const k = still ? 1 : Math.min(since.current / ENTER_S, 1);
    u.uEnter.value = easeOutCubic(k);
    u.uFlare.value = still ? 0 : strength * Math.max(0, 1 - since.current / STRIKE_S) ** 2;
    const settle = clamp01(u.uSettle.value + ((mated ? 1 : -1) * dt) / SETTLE_S);
    u.uSettle.value = settle;
    if (!still && settle < 1) u.uTime.value += dt;
    const settled = mated && settle >= 1;
    if (!settled && (!still || k < 1 || u.uFlare.value > 0)) invalidate();
  });
  return u;
};

// Upright (its normal along z) and flat on the glass (along y)
const quads = mergeShells([
  new PlaneGeometry(2 * REACH, HEIGHT).translate(0, HEIGHT / 2, 0),
  new PlaneGeometry(2 * REACH, 2 * REACH).rotateX(-Math.PI / 2).translate(0, 0.004, 0),
]);

export const checkLightMaterial = (life: Uniforms) =>
  overlayMaterial({
    side: DoubleSide,
    ...ADDED,
    // Hardly there over the other pieces, whose pixels the picture's alpha
    // tells (THROUGH_GLASS): one behind him must not look attacked too
    blendSrc: DstAlphaFactor,
    uniforms: { ...life, uColor: { value: new Color(PALETTE.check) } },
    vertexShader: /* glsl */ `
      varying vec3 vAt;
      varying float vFlat;
      varying vec3 vW;
      void main() {
        vAt = position / vec3(${REACH.toFixed(3)}, ${HEIGHT.toFixed(3)}, ${REACH.toFixed(3)});
        vFlat = normal.y;
        vec4 w = modelMatrix * vec4(position, 1.0);
        vW = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uTime;
      uniform float uEnter;
      uniform float uSettle;
      uniform float uFlare;
      varying vec3 vAt;
      varying float vFlat;
      varying vec3 vW;
      void main() {
        float on = uEnter * (1.0 - uSettle);
        float light;
        if (vFlat > 0.5) {
          // The pool on the glass
          float r2 = dot(vAt.xz, vAt.xz);
          float out1 = max(1.0 - r2, 0.0);
          light = 0.75 * out1 * out1 * on;
        } else {
          // The glow behind him: a few broad tongues that lean and drift past
          // each other, never a line
          float x = vAt.x;
          float h = clamp(vAt.y, 0.0, 1.0);
          float side = max(1.0 - x * x, 0.0);
          float tongue = 0.5 + 0.25 * sin(x * 7.0 + h * 2.0 + uTime * 0.5)
            + 0.25 * sin(x * 11.0 - h * 3.0 - uTime * 0.37 + 1.7);
          float reach = max((0.26 + 0.2 * tongue) * (0.35 + 0.65 * side) * on, 1e-3);
          light = exp(-h / reach) * side * side * side * (1.0 - h) * smoothstep(0.0, 0.1, h);
          // From above, where it would only stand as a line across him, it
          // gives way
          light *= 1.0 - smoothstep(0.55, 0.9, abs(normalize(cameraPosition - vW).y));
        }
        light *= 0.8 + 1.1 * uFlare;
        if (light < 0.002) discard;
        gl_FragColor = vec4(uColor * light, 1.0);
        #include <colorspace_fragment>
      }`,
  });

/** The light round a king in check. */
export const CheckLight = ({
  floor,
  mated,
  strength,
}: {
  floor: Vec3;
  mated: boolean;
  strength: number;
}) => {
  const life = useLife(mated, strength);
  const material = useMemo(() => checkLightMaterial(life), [life]);
  useRetireOnUnmount(material);
  // Once it has sunk into the glass at mate it is gone
  const mesh = useRef<Mesh>(null);
  useFrame(({ camera }) => {
    if (!mesh.current) return;
    mesh.current.visible = life.uSettle.value < 1;
    // Upright, facing the camera
    mesh.current.rotation.y = Math.atan2(
      camera.position.x - floor[0],
      camera.position.z - floor[2],
    );
  });
  return (
    <mesh
      ref={mesh}
      geometry={quads}
      material={material}
      position={[floor[0], floor[1], floor[2]]}
      raycast={noRaycast}
    />
  );
};
