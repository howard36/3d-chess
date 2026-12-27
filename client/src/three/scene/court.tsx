import { useEffect, useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import { AdditiveBlending, Color, DoubleSide, ShaderMaterial } from 'three';
import { dimNow } from './gardenDetail';
import type { GardenDetailProps } from './gardenDetail';
import { noRaycast } from '../noRaycast';
import { shadeUniforms } from './mask';
import { COURT } from './palette';
import { TOWER_MIRROR, towerLight } from './towerLight';
import {
  COURT_SPAN,
  INLAY,
  KNIGHT_WAYS,
  SHADE_AT_VERTEX,
  STONE_HALF,
  stonesGeometry,
} from './courtLayout';

// The court: the near ground between the tower and the colossal board,
// where the board's lines have faded out round the tower's foot. It stays
// the quietest part of the garden, since it lies right under the pieces on
// screen: everything here is a murmur of light added onto the stone (no line
// as bright as the colossal board's), cool and colourless, and sinks into
// the tower's shade like the rest of the garden.
//
// - The stone: the plain is paved as a palace court is, out to the colossal
//   board's frame (courtPaving.ts: square slabs, their corners cut round a
//   small dark diamond).
// - The wet: a film of water lies on the stone, deeper in its hollows, none
//   in the joints; it gives back the tower hanging over it (towerLight.ts's
//   mirror), broken up by the slabs' lean, their worn faces and the joints
//   between them, and holds a pool of the tower's own colours round its foot.
// - The inlay: two rings of light in the stone round the tower, each whole,
//   and spokes running from ring to ring pointing not to the compass but the
//   eight ways a knight jumps.
// - Stepping stones laid in knight's jumps, from the court out to the
//   board's edge between the two knights, who face each other across the
//   path.
//
// Nothing moves: every value is a uniform the garden's copy reads.

/** Brightness of each part (linear light, times its colour). */
const LIGHT = {
  /** The horizon's mist caught in a stepping stone toward grazing. */
  sky: 0.008,
  inlay: 0.0105,
  stone: 0.0022,
  kerb: 0.006,
};
/** The court's inlay and its picture of the tower reach this far: the colossal board has come back. */
export const COURT_REACH = COURT_SPAN.outer[1];

const [wayX, wayZ] = KNIGHT_WAYS[0];

const f = (n: number) => n.toFixed(4);

/** The uniforms COURT_GLSL needs. */
export const courtUniforms = () => ({
  uInlay: { value: new Color(COURT.inlay) },
  uLevelLight: towerLight,
});

/** The wet stone (courtWet): how it gives back the tower. */
const WET = {
  /** Its slope where it is wettest, and where it is only satin (radians). */
  rough: [0.022, 0.085],
  /** How much of the paving's own slope tips the mirror. */
  relief: 0.55,
  /** Its reflectance looking straight down (over water's 0.02, so the mirror shows from above). */
  f0: 0.036,
  /** ...and how fast that grows toward grazing. */
  grazing: 0.5,
  /** How much of the mirror is left where the tower's shade is full. */
  behind: 0.07,
} as const;

/**
 * GLSL: `vec3 courtWet(vec2 p, float r, vec3 view, vec2 slope, float gloss,
 * float lit)`, the tower given back by the wet stone at p (in the world,
 * unlike courtLight's: the tower does not turn with the garden), its slope
 * and gloss the paving's there (courtPaving.ts), with `lit` 1 less the
 * tower's shade.
 */
export const COURT_WET_GLSL = /* glsl */ `
  ${TOWER_MIRROR}
  vec3 courtWet(vec2 p, float r, vec3 view, vec2 slope, float gloss, float lit) {
    float rough = mix(${f(WET.rough[1])}, ${f(WET.rough[0])}, gloss);
    vec3 rd = reflect(view, normalize(vec3(-slope.x * ${f(WET.relief)}, 1.0, -slope.y * ${f(WET.relief)})));
    float graze = 1.0 - abs(view.y);
    float g2 = graze * graze;
    float fresnel = ${f(WET.f0)} + ${f(WET.grazing)} * g2 * g2 * graze;
    float near = 1.0 - smoothstep(${f(COURT_SPAN.outer[0])}, ${f(COURT_SPAN.outer[1])}, r);
    // None of it in the joints, and the most where the stone is wettest
    return towerMirror(p, rd, rough) * fresnel * near * gloss * 1.35 * mix(${f(WET.behind)}, 1.0, lit);
  }`;

/**
 * The inlay, as GLSL for the ground's own shader (stage.tsx), which draws
 * the court's disc of the plain with it (the inlay is light added onto the
 * stone, so it is added there, in the display's values, as blending would
 * add it). It declares `vec3 courtLight(vec2 p, float r)`, the
 * inlay's light at a point of the plain (p in the garden's frame before it
 * turns for Black, r its distance from the centre), before the tower's shade
 * and the lobby's quiet.
 */
export const COURT_GLSL = /* glsl */ `
  uniform vec3 uInlay;
  // A hairline of half-width hw about d = 0, coverage-correct: never
  // thinner than about a pixel, dimmer instead
  float courtHair(float d, float hw) {
    float fw = max(fwidth(d), 1e-5);
    float draw = max(hw, fw * 0.6);
    return clamp((draw - abs(d)) / fw + 0.5, 0.0, 1.0) * (hw / draw);
  }
  vec3 courtLight(vec2 p, float r) {
    float far = 1.0 - smoothstep(30.0, 60.0, distance(vWorld, cameraPosition));
    vec3 col = vec3(0.0);
    {
      // Folded into one eighth of the turn, where the only spoke is (2, 1)
      vec2 o = abs(p);
      if (o.y > o.x) o = o.yx;
      float t = dot(o, vec2(${f(wayX)}, ${f(wayZ)}));
      float across = o.x * ${f(wayZ)} - o.y * ${f(wayX)};
      float inlay = 0.0;
      // The outer ring whole, all the way round
      inlay = max(inlay, courtHair(r - ${f(INLAY.outer)}, 0.03));
      // Each spoke ends at its ring's line, cleanly (no fade short of it)
      float fwT = max(fwidth(t), 1e-5);
      float toOuter = clamp((${f(INLAY.outer)} - t) / fwT + 0.5, 0.0, 1.0);
      inlay = max(inlay, courtHair(r - ${f(INLAY.inner)}, 0.03) * 0.5);
      // From ring to ring, whole
      float along = clamp((t - ${f(INLAY.inner)}) / fwT + 0.5, 0.0, 1.0);
      along *= toOuter;
      inlay = max(inlay, courtHair(across, 0.025) * along * 0.85);
      col += uInlay * inlay * ${f(LIGHT.inlay)} * far;
    }
    return col;
  }`;

const stonesVertex = /* glsl */ `
  uniform float uTurn;
  attribute vec2 aLocal;
  uniform float uDim;
  varying vec2 vLocal;
  varying vec3 vWorld;
  varying float vLit;
  ${SHADE_AT_VERTEX}
  void main() {
    vec3 at = vec3(position.x * uTurn, position.y, position.z * uTurn);
    vec4 w = modelMatrix * vec4(at, 1.0);
    vWorld = w.xyz;
    vLocal = aLocal;
    gl_Position = projectionMatrix * viewMatrix * w;
    vLit = (1.0 - shadeOfClip(gl_Position)) * uDim;
  }`;

const stonesFragment = /* glsl */ `
  uniform vec3 uSheen;
  uniform vec3 uInlay;
  varying vec2 vLocal;
  varying vec3 vWorld;
  varying float vLit;
  float hair(float d, float hw) {
    float fw = max(fwidth(d), 1e-5);
    float draw = max(hw, fw * 0.6);
    return clamp((draw - abs(d)) / fw + 0.5, 0.0, 1.0) * (hw / draw);
  }
  void main() {
    float lit = vLit;
    if (lit < 0.003) discard;
    float far = 1.0 - smoothstep(30.0, 60.0, distance(vWorld, cameraPosition));
    // A stepping stone, polished finer than the paving: it holds more of
    // the horizon's mist, inside a kerb of light
    vec3 view = normalize(vWorld - cameraPosition);
    float sky = exp(-pow(view.y / 0.32, 2.0));
    vec2 d = abs(vLocal);
    float m = max(d.x, d.y);
    float fw = max(fwidth(m), 1e-5);
    float stone = clamp((${f(STONE_HALF)} - m) / fw + 0.5, 0.0, 1.0);
    float kerb = hair(m - ${f(STONE_HALF + 0.05)}, 0.018);
    // The path fades in from the tower's foot: its first stones the faintest
    float outward = smoothstep(8.0, 17.0, length(vWorld.xz));
    vec3 col = (uSheen * stone * (${f(LIGHT.stone)} + sky * ${f(LIGHT.sky)})
      + uInlay * kerb * ${f(LIGHT.kerb)}) * outward;
    col *= lit * far;
    if (max(col.r, max(col.g, col.b)) < 0.0002) discard;
    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
  }`;

/**
 * The court's stepping stones: small quads on the ground, one pass. Its
 * stone and inlay are drawn in the ground's own pass (COURT_GLSL, stage.tsx).
 */
export const Court = ({ turn, dim }: GardenDetailProps) => {
  const geometry = useMemo(stonesGeometry, []);
  const material = useMemo(
    () =>
      new ShaderMaterial({
        depthWrite: false,
        blending: AdditiveBlending,
        side: DoubleSide,
        uniforms: {
          uTurn: { value: 1 },
          uDim: { value: 1 },
          uSheen: { value: new Color(COURT.sheen) },
          uInlay: { value: new Color(COURT.inlay) },
          ...shadeUniforms(),
        },
        vertexShader: stonesVertex,
        fragmentShader: stonesFragment,
      }),
    [],
  );
  useEffect(() => () => geometry.dispose(), [geometry]);
  useEffect(() => () => material.dispose(), [material]);
  material.uniforms.uTurn.value = turn;
  useFrame(() => {
    material.uniforms.uDim.value = dimNow(dim);
  });
  return (
    <mesh
      name="court-stones"
      geometry={geometry}
      material={material}
      renderOrder={-892}
      frustumCulled={false}
      raycast={noRaycast}
    />
  );
};
