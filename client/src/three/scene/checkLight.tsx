import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { AdditiveBlending, Color, CylinderGeometry, DoubleSide } from 'three';
import type { Mesh } from 'three';
import type { IUniform } from 'three';
import { prefersReducedMotion } from '../motion';
import { noRaycast } from '../noRaycast';
import type { Vec3 } from '../types';
import { clamp01, easeOutCubic } from './ease';
import { overlayMaterial } from './overlay';
import { PALETTE, PIECE_SCALE, RING_RADIUS } from './palette';
import { useRetireOnUnmount } from './programs';

// The light round a king in check: the glass he stands on breaks into red
// light, which rises round him in uneven rays, hottest at the glass and gone
// by his waist, drifting slowly round. The held piece's column (selection.tsx)
// in the check's colour and mood: one language of light for everything the
// board marks. It comes in with the check's strike (as strongly as the check
// pulse), and at mate it sinks back into the glass as the king falls.
//
// It keeps within the king's own square, clear of the squares his escape
// moves are marked on.

/** Where the points of the crown on the glass reach (markers.tsx, Check). */
const CROWN_TIPS = RING_RADIUS * PIECE_SCALE + 0.01 + 0.085;
/** How high the tallest rays reach. */
const HEIGHT = 0.44;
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

// Unit height, a little wider at the top: the rays lean out
const wall = new CylinderGeometry(CROWN_TIPS * 1.12, CROWN_TIPS * 0.98, 1, 48, 1, true).translate(
  0,
  0.5,
  0,
);

export const checkLightMaterial = (life: Uniforms) =>
  overlayMaterial({
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: { ...life, uColor: { value: new Color(PALETTE.check) } },
    vertexShader: /* glsl */ `
      varying float vH;
      varying vec2 vAround;
      varying vec3 vN;
      varying vec3 vW;
      void main() {
        vH = position.y;
        vAround = normal.xz;
        vec4 w = modelMatrix * vec4(position.x, position.y * ${HEIGHT.toFixed(3)}, position.z, 1.0);
        vW = w.xyz;
        vN = mat3(modelMatrix) * normal;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uTime;
      uniform float uEnter;
      uniform float uSettle;
      uniform float uFlare;
      varying float vH;
      varying vec2 vAround;
      varying vec3 vN;
      varying vec3 vW;
      void main() {
        float h = clamp(vH, 0.0, 1.0);
        // The rays: a few broad ones of uneven height, finer ones within,
        // drifting past each other
        float a = atan(vAround.y, vAround.x + 1e-5);
        float broad = 0.5 + 0.5 * sin(a * 5.0 + uTime * 0.35 + 1.3 * sin(a * 2.0 - uTime * 0.2));
        float fine = 0.5 + 0.5 * sin(a * 17.0 - uTime * 0.5 + 2.0 * sin(a * 3.0));
        float ray = broad * (0.65 + 0.35 * fine);
        float reach = (0.3 + 0.7 * ray) * uEnter * (1.0 - uSettle);
        float up = clamp(h / max(reach, 1e-3), 0.0, 1.0);
        float light = pow(1.0 - up, 2.2) * (0.3 + 0.7 * ray);
        // Soft at its outline, clear in front of the king; from above, where
        // its walls would only ring him, it gives way
        vec3 v = normalize(cameraPosition - vW);
        float facing = abs(dot(normalize(vN + vec3(0.0, 1e-5, 0.0)), v));
        float edge = (0.06 + 1.2 * (1.0 - facing)) * smoothstep(0.0, 0.65, facing);
        float side = 1.0 - 0.85 * smoothstep(0.6, 0.9, abs(v.y));
        light *= edge * side * (0.9 + 1.1 * uFlare);
        if (light < 0.003) discard;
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
  useFrame(() => {
    if (mesh.current) mesh.current.visible = life.uSettle.value < 1;
  });
  return (
    <mesh
      ref={mesh}
      geometry={wall}
      material={material}
      position={[floor[0], floor[1], floor[2]]}
      raycast={noRaycast}
    />
  );
};
