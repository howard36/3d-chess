import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { AdditiveBlending, Color, DoubleSide, PlaneGeometry, ShaderMaterial } from 'three';
import type { Mesh } from 'three';
import type { IUniform } from 'three';
import { prefersReducedMotion } from '../motion';
import { noRaycast } from '../noRaycast';
import type { Vec3 } from '../types';
import { clamp01, easeOutCubic } from './ease';
import { lyingOrder } from './layers';
import { BENEATH } from './overlay';
import { PALETTE } from './palette';
import { useRetireOnUnmount } from './programs';
import { shared } from './dispose';

// The light round a king in check: the glass he stands on glows red round
// his foot, a soft pool in the check's colour that breathes slowly. It comes
// in with the check's strike (as strongly as the check pulse), and at mate it
// sinks back into the glass as the king falls. It lies flat on the glass and
// keeps within his own square, clear of the squares his escape moves are
// marked on and of the pieces beside him: only he looks attacked. A board
// before his covers it (layers.ts): he and his crown show through every one.

/** How far out the light reaches (a square is 1 across). */
const REACH = 0.47;
/** How long the check's strike lasts (markers.tsx). */
const STRIKE_S = 0.95;
/** How long the light takes to come up in the glass. */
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

const pool = shared(
  new PlaneGeometry(2 * REACH, 2 * REACH).rotateX(-Math.PI / 2).translate(0, 0.004, 0),
);

export const checkLightMaterial = (life: Uniforms) =>
  new ShaderMaterial({
    ...BENEATH,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: { ...life, uColor: { value: new Color(PALETTE.check) } },
    vertexShader: /* glsl */ `
      varying vec2 vAt;
      void main() {
        vAt = position.xz / ${REACH.toFixed(3)};
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uTime;
      uniform float uEnter;
      uniform float uSettle;
      uniform float uFlare;
      varying vec2 vAt;
      void main() {
        float open = max(1.0 - dot(vAt, vAt), 0.0);
        float breath = 0.92 + 0.08 * sin(uTime * 1.1);
        float light = 0.75 * open * open * uEnter * (1.0 - uSettle) * breath * (0.8 + 1.1 * uFlare);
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
    mesh.current.renderOrder = lyingOrder('check', floor[1], camera.position.y);
  });
  return (
    <mesh
      ref={mesh}
      geometry={pool}
      material={material}
      position={[floor[0], floor[1], floor[2]]}
      raycast={noRaycast}
    />
  );
};
