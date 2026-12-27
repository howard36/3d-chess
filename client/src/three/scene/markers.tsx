import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Box3, Color, DoubleSide, PlaneGeometry, Vector3 } from 'three';
import type { IUniform } from 'three';
import type { DamageBox } from './damage';
import { prefersReducedMotion } from '../motion';
import { LAYER } from './layers';
import { LastMoveLine, tubeGeometry, tubeVertex } from './line';
import { tracePath } from './markerGeometry';
import { noRaycast } from '../noRaycast';
import type { LastMoveMarkerProps, MarkerProps, Vec3 } from '../types';
import { claimed, heldAt, useClaim } from './claims';
import type { ClaimKind } from './claims';
import { clamp01, easeOutCubic, easeOutQuad, smooth, toward } from './ease';
import { LEVEL_FOCUS_MS, STEP_BACK } from './focus';
import { ADDED, OVER, overlayMaterial } from './overlay';
import { SHEETS_GLSL } from './grounding';
import {
  FRAME,
  LEVEL_COLORS,
  levelAt,
  MARK_HOVER_GROW,
  MARK_RADIUS,
  PALETTE,
  PIECE_SCALE,
  RING_RADIUS,
} from './palette';
import { CheckLight } from './checkLight';
import { useRetireOnUnmount } from './programs';

// The marks of play, one family of thin circles of light lying on the glass:
//
// - where a piece may go: a thin circle of its level's light, lifted toward
//   white, round a disc of the level's colour, with a halo of it on the glass
//   outside, so circles of two levels that cross on screen are told apart; a
//   step quieter through each nearer level's glass. Under the pointer the
//   circle turns a soft gold (a colour no level uses), the fill deepens
//   (fuller, a deeper colour at its heart) and the circle grows a little,
//   eased over 200 ms. It looks the same from every
//   angle; while the pointer is on another level it steps back with its own
//   level's glass (STEP_BACK).
// - a capture: the same circle in red, drawn in place of the victim's own
//   level ring (which steps aside, claims.ts), so two circles never stack;
//   its one idea is four arcs of one radius and length turning slowly and
//   evenly round the victim. Hover as above.
// - the last move: a thin continuous line of see-through mint light, a
//   soft glow of the line's own mint travelling calmly along it, from a
//   small circle where the piece started to the same circle, larger, round
//   the piece where it landed,
//   running from the centre of one square to the centre of the other (pieces
//   hide the line wherever it passes behind them, and the piece that moved
//   stands on its end).
// - the better move (a finished game's review, where a marked move was
//   played): a still line of amber light from a small circle on the square
//   the better move left to a circle a little wider than a piece's ring
//   where it would have landed, drawn at once and never moving, so the
//   board asks for no frames while it shows.
// - check: a crown of red light lying round the king in place of his ring, a
//   band with eight points. It strikes when check arrives (it lands a little
//   large, flashes and sends one strong wave out), then breathes slowly,
//   one faint ripple leaving it with each breath. Rays of red light
//   rise round him (checkLight.tsx). From each piece giving check a thin,
//   dim red line runs to him, drawn in from the checker as the check strikes,
//   a soft glow of bright red travelling along it towards him, so
//   a check from another level, or one uncovered by the piece that moved
//   (a double check), shows where it comes from. At mate it all settles as
//   the king falls, the lines staying (without their glow) to show what
//   mated him.
//
// Every flat mark is one quad shaded by a signed distance, crisp at any
// angle, and drawn over every level (LAYER), so a mark three levels down
// reads as clearly as one on top.

const KIND = { quiet: 0, capture: 1, trace: 2, check: 3 } as const;
type Kind = keyof typeof KIND;

/** How much of what lies under a mark its light holds back. */
const MARK_HELD = 0.85;

const vertexShader = /* glsl */ `
  uniform float uQuad;
  varying vec2 vP;
  varying vec3 vAt;
  void main() {
    vAt = (modelMatrix * vec4(position, 1.0)).xyz;
    vP = (uv - 0.5) * uQuad;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;

const fragmentShader = /* glsl */ `
  #define HOVER_GOLD vec3(${new Color(PALETTE.move)
    .toArray()
    .map((v) => v.toFixed(4))
    .join(', ')})
  #define MARK_HOVER_GROW ${MARK_HOVER_GROW.toFixed(3)}
  uniform int uKind;
  uniform vec3 uColor;
  uniform vec3 uFill;
  uniform vec3 uDeep;
  uniform float uRadius;
  uniform float uWidth;
  uniform float uFillA;
  uniform float uWashA;
  uniform float uHover;
  uniform float uGrow;
  uniform float uTime;
  uniform float uPulse;
  uniform float uStrength;
  uniform float uReveal;
  uniform float uAmount;
  uniform float uOpacity;
  uniform float uSettle;
  varying vec2 vP;
  varying vec3 vAt;

  const float TAU = 6.2831853;
  ${SHEETS_GLSL}

  // A line of half-width w at signed distance d: crisp, never thinner than
  // about a pixel (fainter instead)
  float stroke(float d, float w) {
    float fw = max(fwidth(d), 1e-5);
    float ww = max(w, fw * 0.7);
    return (1.0 - smoothstep(ww - fw, ww + fw, abs(d))) * min(w / ww, 1.0);
  }
  float fillOf(float d) {
    float fw = max(fwidth(d), 1e-5);
    return 1.0 - smoothstep(-fw, fw, d);
  }
  vec4 over(vec4 dst, vec3 c, float a) {
    return vec4(c * a + dst.rgb * (1.0 - a), a + dst.a * (1.0 - a));
  }

  // Distance to four arcs on a circle of radius ra, each spanning this share
  // of its quarter, turned by this angle; round-ended, nothing inside
  float arcs(vec2 p, float ra, float span, float turn) {
    float q = TAU / 4.0;
    float phi = mod(atan(p.y, p.x) + turn + q * 0.5, q) - q * 0.5;
    float hs = span * q * 0.5;
    float r = length(p);
    if (abs(phi) < hs) return abs(r - ra);
    vec2 local = r * vec2(cos(phi), sin(phi));
    return length(local - ra * vec2(cos(hs), sign(phi) * sin(hs)));
  }

  void main() {
    vec4 c = vec4(0.0);
    if (uKind == 0 || uKind == 1) {
      // Grows in on arrival, and a little under the pointer
      float s = mix(0.86, 1.0, uGrow) * (1.0 + (MARK_HOVER_GROW - 1.0) * uHover);
      vec2 p = vP / s;
      float r = length(p);
      float R = uRadius;
      float k = r / R;
      bool capture = uKind == 1;
      float inside = fillOf(r - R);
      // The fill: a disc of light lying on its square, deeper toward its rim
      // at rest as light pools at the edge of a lens; under the pointer
      // fuller and deeper at the heart
      float rest = uFillA * (0.62 + 0.38 * k * k);
      float held = uHover * (0.2 + 0.1 * (1.0 - k));
      vec3 fc = mix(uFill, uDeep, uHover * (1.0 - k * k));
      c = over(c, fc, inside * min(rest + held, 0.92));
      // Just inside the rim, a wash of its own live colour
      c = over(c, uColor, exp(-max(R - r, 0.0) / (0.16 * R)) * inside * uWashA);
      float line;
      vec3 lineColor = uColor;
      if (capture) {
        // The victim's square is taken: a whole ring round it, and over the
        // ring four strong arcs of one radius and one length, turning at one
        // slow, even speed
        line = max(stroke(r - R, uWidth * 0.8) * 0.7,
          stroke(arcs(p, R, 0.6, uTime * TAU / 16.0), uWidth * 2.3));
      } else {
        line = stroke(r - R, uWidth);
        // Under the pointer the circle itself turns gold
        lineColor = mix(uColor, HOVER_GOLD, uHover);
      }
      // A halo of its colour on the glass round it
      c = over(c, uFill, exp(-max(r - R, 0.0) / (0.17 * R)) * (1.0 - inside) * uFillA * 0.6
        * (1.0 - smoothstep(R * 1.35, R * 1.6, r)));
      c = over(c, lineColor, line * uOpacity);
      // Tied to its level: quieter through a nearer sheet (never lost), as the
      // level itself is, so marks of two levels that cross on screen are told
      // apart (never under the pointer, nor a capture, which has its victim)
      if (!capture) {
        float seen = 1.0;
        for (int k = 0; k < ${FRAME.levelY.length}; k++)
          seen *= 1.0 - 0.5 * sheetBefore(cameraPosition, vAt, k);
        c *= mix(0.42 + 0.58 * seen, 1.0, uHover);
      }
    } else if (uKind == 2) {
      // The last move: a thin circle with a faint fill, drawn in round from
      // its far side
      float r = length(vP);
      float along = fract(atan(vP.y, vP.x) / TAU + 0.25);
      float shown = step(along, uReveal);
      c = over(c, uColor, fillOf(r - uRadius) * uFillA * min(uReveal * 2.0, 1.0));
      c = over(c, uColor, stroke(r - uRadius, uWidth) * uOpacity * shown);
    } else {
      // Check: a crown of red light round the king, a band with eight points.
      // It lands a little large and closes onto him as the strike fades
      float S = uStrength;
      float strike = uPulse * uPulse;
      vec2 p = vP / (1.0 + 0.2 * S * strike);
      float r = length(p);
      float R = uRadius;
      float seg = TAU / 8.0;
      float phi = mod(atan(p.y, p.x) + seg * 0.5, seg) - seg * 0.5;
      float tine = max(0.0, 1.0 - abs(phi) / (seg * 0.32));
      float outer = R + 0.085 * tine;
      float inner = R - 0.05;
      // While check lasts it breathes; at mate it settles, dimmer and still
      float live = 1.0 - uSettle;
      float breath = 0.5 - 0.5 * cos(uTime * TAU / 3.2);
      float glow = (0.86 + 0.28 * breath * live) * (1.0 + 2.2 * S * strike) * (1.0 - 0.45 * uSettle);
      float band = fillOf(r - outer) * (1.0 - fillOf(r - inner));
      c = over(c, uColor, band * 0.22 * glow);
      c = over(c, uColor, fillOf(r - inner) * 0.07);
      c = over(c, uColor, stroke(r - outer, uWidth) * min(uOpacity * glow, 1.0));
      c = over(c, uColor, stroke(r - inner, uWidth * 0.7) * 0.6 * uOpacity);
      // One faint ripple leaves it at the height of each breath
      float ph = fract(uTime / 3.2 - 0.5);
      float rr = mix(R + 0.1, 0.72, 1.0 - (1.0 - ph) * (1.0 - ph));
      float fade = (1.0 - ph) * (1.0 - ph) * smoothstep(0.0, 0.08, ph) * 0.45 * live * step(1.6, uTime);
      c = over(c, uColor, stroke(r - rr, 0.008) * fade);
      // The strike: one strong wave out, trailing a soft glow
      float e = 1.0 - (1.0 - uPulse) * (1.0 - uPulse);
      float wave = mix(0.8, R + 0.06, e);
      float wa = min(S * uPulse, 1.0);
      c = over(c, uColor, stroke(r - wave, 0.018) * wa * 0.95);
      c = over(c, uColor, exp(-max(wave - r, 0.0) / 0.1) * step(r, wave) * step(R, r) * 0.3 * wa);
    }
    c.a *= uAmount * uGrow;
    c.rgb *= uAmount * uGrow;
    if (c.a < 0.003) discard;
    gl_FragColor = vec4(c.rgb / c.a, c.a);
    #include <colorspace_fragment>
    // Laid over a piece seen through the glass as the glass is (OVER): the
    // piece, and the light round its foot, stay clear of a nearer level's mark
    gl_FragColor = vec4(gl_FragColor.rgb * c.a, ${MARK_HELD.toFixed(2)} * c.a);
  }`;

const planes = new Map<number, PlaneGeometry>();
const planeFor = (size: number) => {
  const key = Math.round(size * 1000);
  let g = planes.get(key);
  if (!g) {
    g = new PlaneGeometry(size, size).rotateX(-Math.PI / 2);
    planes.set(key, g);
  }
  return g;
};

interface MarkProps {
  floor: Vec3;
  kind: Kind;
  color: string;
  radius: number;
  width: number;
  fill?: string;
  deep?: string;
  fillA?: number;
  /** A faint wash of the outline's colour just inside it (moves). */
  washA?: number;
  opacity?: number;
  hovered?: boolean;
  /** Grow in over this long when mounted (0: at once). */
  growMs?: number;
  /** Draw in round the circle over this long, after `delayMs` (0: whole at once). */
  drawMs?: number;
  delayMs?: number;
  /** Strike once on mount, this strongly (check; 0: none). */
  pulse?: number;
  /** Keep frames coming while up (a capture's idea, the check's breath). */
  animate?: boolean;
  /** Step aside while a marker of one of these kinds has taken this floor. */
  yieldTo?: ClaimKind[];
  /** Step aside while the held piece stands here (its own circle is there). */
  yieldHeld?: boolean;
  /** Settle (check at mate): dim a little and hold still. */
  settle?: boolean;
  /** Step back with its level's glass (the player is attending to another level). */
  dim?: boolean;
  renderOrder?: number;
}

const HOVER_MS = 200;
/** How long the check's strike takes to fade. */
const STRIKE_MS = 950;
/** How strongly the strike lands, and the light round him comes in with it. */
const CHECK_PULSE = 0.9;

/** A mark's material (Mark), with these uniforms. */
export const markMaterial = (uniforms: Record<string, IUniform> = {}) =>
  overlayMaterial({
    ...OVER,
    side: DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    uniforms,
    vertexShader,
    fragmentShader,
  });

/** One mark flat on the glass at a cell's floor. */
const Mark = ({
  floor,
  kind,
  color,
  radius,
  width,
  fill,
  deep,
  fillA = 0,
  washA = 0,
  opacity = 1,
  hovered = false,
  growMs = 160,
  drawMs = 0,
  delayMs = 0,
  pulse = 0,
  animate = false,
  yieldTo,
  yieldHeld = false,
  settle = false,
  dim = false,
  renderOrder = LAYER.marker,
}: MarkProps) => {
  const invalidate = useThree((s) => s.invalidate);
  // The quad holds what the mark draws (a fragment shaded outside it costs
  // as much as one inside)
  const quad =
    kind === 'check' ? 2.1 : kind === 'capture' ? radius * 3.3 + 0.08 : (radius * 1.4 + 0.1) * 2;
  const material = useMemo(
    () =>
      markMaterial({
        uKind: { value: KIND[kind] },
        uColor: { value: new Color(color) },
        uFill: { value: new Color() },
        uDeep: { value: new Color() },
        uRadius: { value: radius },
        uWidth: { value: width },
        uFillA: { value: fillA },
        uWashA: { value: washA },
        uHover: { value: 0 },
        uGrow: { value: growMs > 0 ? 0 : 1 },
        uTime: { value: 0 },
        uPulse: { value: pulse > 0 && !prefersReducedMotion() ? 1 : 0 },
        uStrength: { value: pulse },
        uReveal: { value: drawMs > 0 ? 0 : 1 },
        uAmount: { value: 1 },
        uOpacity: { value: opacity },
        uSettle: { value: 0 },
        uQuad: { value: quad },
      }),
    // Made once; the uniforms follow the props below
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  useRetireOnUnmount(material);
  const u = material.uniforms;
  (u.uColor.value as Color).set(color);
  (u.uFill.value as Color).set(fill ?? color);
  (u.uDeep.value as Color).set(deep ?? fill ?? color);
  u.uRadius.value = radius;
  u.uWidth.value = width;
  u.uFillA.value = fillA;
  u.uWashA.value = washA;
  u.uOpacity.value = opacity;
  u.uStrength.value = pulse;
  u.uQuad.value = quad;
  // The pointer came or went, or the mark changed: draw a frame for it (and
  // only then: a board render that changes nothing here draws nothing)
  const [fx, fy, fz] = floor;
  useEffect(
    () => invalidate(),
    [
      invalidate,
      hovered,
      color,
      fill,
      deep,
      radius,
      width,
      fillA,
      washA,
      opacity,
      pulse,
      quad,
      settle,
      dim,
      yieldHeld,
      fx,
      fy,
      fz,
    ],
  );

  const age = useRef(0);
  const hover = useRef(0);
  const back = useRef(dim ? 1 : 0);
  const still = prefersReducedMotion();
  useFrame((_, delta) => {
    const dt = Math.min(delta, 1 / 8);
    age.current += dt * 1000;
    let moving = false;
    // The grow-in on arrival
    if (u.uGrow.value < 1) {
      u.uGrow.value = easeOutCubic(Math.min(age.current / growMs, 1));
      moving = true;
    }
    // Hover eases in and out over HOVER_MS (smoothstep of a steady ramp)
    const goal = hovered ? 1 : 0;
    if (hover.current !== goal) {
      hover.current = toward(hover.current, goal, (Math.min(delta, 1 / 20) * 1000) / HOVER_MS);
      u.uHover.value = smooth(hover.current);
      moving = true;
    }
    // Steps back with its level's glass, at the glass's pace (plates.tsx)
    const backGoal = dim ? 1 : 0;
    if (back.current !== backGoal) {
      back.current = toward(
        back.current,
        backGoal,
        (Math.min(delta, 1 / 20) * 1000) / LEVEL_FOCUS_MS,
      );
      moving = true;
    }
    if (u.uPulse.value > 0) {
      u.uPulse.value = Math.max(0, 1 - age.current / STRIKE_MS);
      moving = true;
    }
    if (drawMs > 0 && u.uReveal.value < 1) {
      u.uReveal.value = easeOutQuad(clamp01((age.current - delayMs) / drawMs));
      moving = true;
    }
    if (settle && u.uSettle.value < 1) {
      u.uSettle.value = Math.min(1, u.uSettle.value + dt / 0.6);
      moving = true;
    }
    if (animate && !still && u.uSettle.value < 1) {
      u.uTime.value += dt;
      moving = true;
    }
    let amount = 1 - STEP_BACK * back.current;
    if (yieldTo) {
      probe.x = floor[0];
      probe.y = floor[1];
      probe.z = floor[2];
      if (claimed(probe, yieldTo)) amount = 0;
    }
    if (yieldHeld) {
      const held = heldAt();
      if (held && isStacked(held, floor) && Math.abs(held[1] - floor[1]) < 0.3) amount = 0;
    }
    u.uAmount.value = amount;
    if (moving) invalidate();
  });

  return (
    <mesh
      geometry={planeFor(quad)}
      material={material}
      position={[floor[0], floor[1] + 0.012, floor[2]]}
      renderOrder={renderOrder}
      raycast={noRaycast}
    />
  );
};

const probe = { x: 0, y: 0, z: 0 };

// --- The marker set -----------------------------------------------------------------------

/** Radius of the level ring at a piece's foot (world units). */
const FOOT_RING = RING_RADIUS * PIECE_SCALE;
const QUIET_RADIUS = MARK_RADIUS.quiet;
const CAPTURE_RADIUS = MARK_RADIUS.capture;
const TRACE_TO = FOOT_RING;
/** The last move's circle where it started: the same circle, smaller. */
const TRACE_FROM_SCALE = 0.64;
const FROM_YIELDS: ClaimKind[] = ['quiet', 'capture'];
const TO_YIELDS: ClaimKind[] = ['capture'];

/** Whether two floors are in the same column (straight above or below each other). */
const isStacked = (a: Vec3, b: Vec3) =>
  Math.abs(a[0] - b[0]) < 1e-3 && Math.abs(a[2] - b[2]) < 1e-3;

const levelDeep = LEVEL_COLORS.map((c) => `#${new Color(c).multiplyScalar(0.62).getHexString()}`);

/** A destination's circle: its level's colour, lifted toward white into a live light. */
const levelLive = LEVEL_COLORS.map(
  (c) => `#${new Color(c).lerp(new Color('#ffffff'), 0.38).getHexString()}`,
);

export const Quiet = ({ floor, hovered, dim }: MarkerProps) => {
  // The small circle where the last move started steps aside for it
  useClaim('quiet', floor);
  const level = levelAt(floor[1]);
  return (
    <Mark
      floor={floor}
      kind="quiet"
      color={levelLive[level]}
      fill={LEVEL_COLORS[level]}
      deep={levelDeep[level]}
      fillA={0.6}
      washA={0.3}
      radius={QUIET_RADIUS}
      width={0.012}
      opacity={0.95}
      hovered={hovered}
      dim={dim}
    />
  );
};

export const Capture = ({ floor, hovered = false, dim }: MarkerProps) => {
  useClaim('capture', floor);
  return (
    <Mark
      floor={floor}
      kind="capture"
      color={PALETTE.capture}
      fill={PALETTE.capture}
      deep="#8a1712"
      fillA={0.42}
      washA={0.2}
      radius={CAPTURE_RADIUS}
      width={0.008}
      opacity={0.92}
      hovered={hovered}
      dim={dim}
      animate
    />
  );
};

// The Selection marker lives in selection.tsx, with the held piece's light.

/**
 * The last move: a thin circle of mint round the piece where it landed
 * (in place of its level ring; drawn in as it lands), the same circle
 * smaller where it started, and a thin continuous line between them with a
 * calm shimmer travelling along it. The circle where it started steps aside
 * for a destination on that square; the one where it landed for a capture,
 * or for the held piece's own circle.
 */
export const LastMove = ({ from, to, fresh = false, glideMs = 0 }: LastMoveMarkerProps) => {
  // The line draws on as the piece sets off; the destination's mark as it arrives
  const lineDelay = glideMs * 0.3;
  useClaim('trace', to.floor);
  return (
    <>
      <Mark
        floor={from.floor}
        kind="trace"
        color={PALETTE.trace}
        fillA={0.05}
        radius={TRACE_TO * TRACE_FROM_SCALE}
        width={0.0085}
        opacity={0.8}
        growMs={0}
        yieldTo={FROM_YIELDS}
      />
      <Mark
        floor={to.floor}
        kind="trace"
        color={PALETTE.trace}
        fillA={0.05}
        radius={TRACE_TO}
        width={0.0085}
        opacity={0.8}
        growMs={0}
        drawMs={fresh ? 320 : 0}
        delayMs={fresh ? glideMs * 0.8 : 0}
        yieldTo={TO_YIELDS}
        yieldHeld
        renderOrder={LAYER.marker + 0.1}
      />
      <LastMoveLine
        from={from.floor}
        to={to.floor}
        color={PALETTE.trace}
        radius={TRACE_LINE.radius}
        lift={LINE_LIFT}
        opacity={TRACE_LINE.opacity}
        drawInMs={fresh ? LINE_DRAW_MS : 0}
        drawInDelayMs={fresh ? lineDelay : 0}
      />
      <Shimmer
        from={from.floor}
        to={to.floor}
        radius={TRACE_LINE.radius}
        delayMs={fresh ? lineDelay + LINE_DRAW_MS : 0}
      />
    </>
  );
};

/**
 * The better move where a marked move was played (the game's review): an
 * amber line between the two squares, a small circle where it starts and a
 * wider one where it lands, clear of the ring at a piece's foot. It claims
 * no ring and plays nothing: a still mark of the scene's own programs.
 */
export const Better = ({ from, to }: { from: MarkerProps; to: MarkerProps }) => (
  // Named for tests and tools (e2e/analysis.spec.ts)
  <group name="better-move">
    <Mark
      floor={from.floor}
      kind="trace"
      color={PALETTE.better}
      fillA={0.06}
      radius={TRACE_TO * BETTER_FROM_SCALE}
      width={0.0085}
      opacity={0.9}
      growMs={0}
    />
    <Mark
      floor={to.floor}
      kind="trace"
      color={PALETTE.better}
      fillA={0.05}
      radius={TRACE_TO + BETTER_TO_GAP}
      width={0.0085}
      opacity={0.9}
      growMs={0}
      renderOrder={LAYER.marker + 0.1}
    />
    <LastMoveLine
      from={from.floor}
      to={to.floor}
      color={PALETTE.better}
      radius={BETTER_RADIUS}
      lift={LINE_LIFT + 0.008}
      opacity={BETTER_STRENGTH}
    />
  </group>
);

/** The better move's circle where it starts, smaller than the last move's. */
const BETTER_FROM_SCALE = 0.42;
/** How far the better move's circle where it lands stands outside a piece's ring. */
const BETTER_TO_GAP = 0.045;
/** How bright the better move's line is, 0–1: more than the last move's, having no shimmer. */
const BETTER_STRENGTH = 0.95;
/** Its tube's radius, which the last move's line shares: enough that a short line still reads. */
const BETTER_RADIUS = 0.011;

/**
 * The last-move line: its circles' mint at half strength, so it weighs less
 * and the shimmer of that mint at full strength travelling along it shows,
 * as the check's line (also at half strength) under its glow; as thick as
 * the better move's, thinner than the check's.
 */
const TRACE_LINE = { opacity: 0.78, radius: BETTER_RADIUS };

// The shimmer on the last-move line: a soft glow of the line's own mint at
// full strength, a little wider than the line, travelling along it from
// where the move started to where it ended, one every SHIMMER.spacing,
// added to the line's light so it shows while the line itself stays faint.
const LINE_LIFT = 0.02;
const LINE_DRAW_MS = 380;
const SHIMMER = { speed: 0.45, spacing: 1.8, length: 0.32, peak: 0.75 };
const SHIMMER_MINT = PALETTE.trace;
/**
 * A pulse's glow, exp(-x² · falloff) at x pulse-lengths from its centre, and
 * the cut-off under which the shader draws no fragment: the shader and
 * shimmerLit's box both read them here.
 */
export const SHIMMER_GLOW = { falloff: 4, cut: 0.002 };

export const shimmerMaterial = () =>
  overlayMaterial({
    ...ADDED,
    uniforms: {
      uColor: { value: new Color(SHIMMER_MINT) },
      uTime: { value: 0 },
      uFade: { value: 0 },
      uSpeed: { value: SHIMMER.speed },
      uSpacing: { value: SHIMMER.spacing },
      uLength: { value: SHIMMER.length },
      uPeak: { value: SHIMMER.peak },
    },
    vertexShader: tubeVertex,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uTime;
      uniform float uFade;
      uniform float uSpeed;
      uniform float uSpacing;
      uniform float uLength;
      uniform float uPeak;
      varying float vAlong;
      varying vec3 vNormal;
      varying vec3 vView;
      void main() {
        // One soft pulse per spacing, the first entering at the start
        float f = fract((vAlong - uTime * uSpeed + uLength) / uSpacing + 0.5);
        float x = (f - 0.5) * uSpacing / uLength;
        float glow = exp(-x * x * ${SHIMMER_GLOW.falloff.toFixed(1)});
        // Soft across: brightest down the middle, nothing at the edges
        float facing = abs(dot(normalize(vNormal), normalize(vView)));
        float a = glow * facing * facing * uPeak * uFade;
        if (a < ${SHIMMER_GLOW.cut}) discard;
        gl_FragColor = vec4(uColor * a, a);
        #include <colorspace_fragment>
      }`,
  });

const pathStart = new Vector3();
const pathEnd = new Vector3();

/**
 * The part of a shimmer's straight tube (`from` to `to`, `radius` thick) its
 * pulses light now, as its shader lights them (no fragment of a pulse is
 * drawn beyond where its glow at full facing falls under SHIMMER_GLOW.cut): a
 * frame of the shimmer travelling redraws only its pulses, not the whole
 * line (damage.ts). Its `aAlong` is the distance along the line, the caps
 * running a radius past either end.
 */
export const shimmerLit = (
  from: Vec3,
  to: Vec3,
  radius: number,
  u: Record<string, IUniform>,
  out: Box3,
): Box3 | null => {
  const level = u.uPeak.value * u.uFade.value;
  const { falloff, cut } = SHIMMER_GLOW;
  if (!(level >= cut)) return null;
  const length = u.uLength.value as number;
  const spacing = u.uSpacing.value as number;
  // How far along from a pulse's centre it still shows (a hair over, for rounding)
  const half = Math.sqrt(Math.log(level / cut) / falloff) * length * 1.01 + 1e-4;
  pathStart.fromArray(from);
  pathEnd.fromArray(to);
  const total = pathStart.distanceTo(pathEnd);
  const lo = -radius;
  const hi = total + radius;
  // The pulses' centres: along = time * speed - length + k * spacing
  const first = (u.uTime.value as number) * (u.uSpeed.value as number) - length;
  const kMin = Math.ceil((lo - half - first) / spacing);
  const kMax = Math.floor((hi + half - first) / spacing);
  if (kMin > kMax) return null;
  const a0 = Math.max(lo, first + kMin * spacing - half);
  const a1 = Math.min(hi, first + kMax * spacing + half);
  if (a1 < a0) return null;
  const k = total > 0 ? 1 / total : 0;
  out.makeEmpty();
  out.expandByPoint(
    pathEnd
      .clone()
      .sub(pathStart)
      .multiplyScalar(a0 * k)
      .add(pathStart),
  );
  out.expandByPoint(
    pathEnd
      .sub(pathStart)
      .multiplyScalar(a1 * k)
      .add(pathStart),
  );
  return out.expandByScalar(radius);
};

const Shimmer = ({
  from,
  to,
  radius,
  delayMs,
  color = SHIMMER_MINT,
  peak = SHIMMER.peak,
  lift = LINE_LIFT,
}: {
  from: Vec3;
  to: Vec3;
  radius: number;
  delayMs: number;
  /** Its light (the line's own mint on the last move's). */
  color?: string;
  /** How bright it is at its height, 0–1. */
  peak?: number;
  /** How high it rides, with its line. */
  lift?: number;
}) => {
  const invalidate = useThree((s) => s.invalidate);
  const key = JSON.stringify([from, to, radius, lift]);
  const material = useMemo(shimmerMaterial, []);
  const [geometry, damageBox] = useMemo(() => {
    const [a, b] = tracePath(from, to, { lift });
    const thick = radius * 2.4;
    const lit: DamageBox = (out) => shimmerLit(a, b, thick, material.uniforms, out);
    return [
      tubeGeometry([a, b], { radius: thick, radialSegments: 8, capSegments: 2 }),
      { damageBox: lit },
    ] as const;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on the values themselves
  }, [key]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  useRetireOnUnmount(material);
  (material.uniforms.uColor.value as Color).set(color);
  material.uniforms.uPeak.value = peak;
  const since = useRef(-delayMs / 1000);
  const still = prefersReducedMotion();
  useEffect(() => invalidate(), [invalidate]);
  useFrame((_, delta) => {
    if (still) return;
    since.current += Math.min(delta, 1 / 20);
    const u = material.uniforms;
    u.uTime.value = Math.max(since.current, 0);
    u.uFade.value = clamp01(since.current / 0.4);
    invalidate();
  });
  if (still) return null;
  return (
    <mesh
      geometry={geometry}
      material={material}
      userData={damageBox}
      renderOrder={LAYER.trace + 0.2}
      raycast={noRaycast}
      frustumCulled={false}
    />
  );
};

// --- Check --------------------------------------------------------------------------------

/**
 * How bright and thick a line of check is: a dim red, so the shimmer of the
 * check's own bright red travelling along it, from the checker to the king,
 * is what catches the eye (and how bright that shimmer is).
 */
const CHECK_LINE = { opacity: 0.5, radius: 0.014, shimmer: 0.6 };
const CHECK_LINE_LIFT = LINE_LIFT + 0.004;
/** How long a line of check takes to draw in from its checker, as the check strikes. */
const CHECK_LINE_DRAW_MS = 320;

/**
 * Check: a crown of red light lying round the king in place of his ring; it
 * strikes when check arrives, then breathes slowly. Red light rises round
 * him (checkLight.tsx), and a dim red line runs to him from each of `checkers`,
 * the floors of the pieces giving check, drawn in as the check strikes, with
 * a glow of bright red travelling along it to him. At mate it all settles as
 * the king falls; the lines stay, their glow gone.
 */
export const Check = ({
  floor,
  checkers = [],
  mated = false,
}: MarkerProps & { checkers?: MarkerProps[] }) => {
  useClaim('check', floor);
  const drawMs = prefersReducedMotion() ? 0 : CHECK_LINE_DRAW_MS;
  return (
    <>
      {checkers.map((checker) => (
        <group key={checker.floor.join(',')}>
          <LastMoveLine
            from={checker.floor}
            to={floor}
            color={PALETTE.check}
            radius={CHECK_LINE.radius}
            // Just above the last move's line, which often shares its first square
            lift={CHECK_LINE_LIFT}
            opacity={CHECK_LINE.opacity}
            drawInMs={drawMs}
          />
          {/* (Still at mate, as the crown settles) */}
          {!mated && (
            <Shimmer
              from={checker.floor}
              to={floor}
              radius={CHECK_LINE.radius}
              delayMs={drawMs}
              color={PALETTE.check}
              peak={CHECK_LINE.shimmer}
              lift={CHECK_LINE_LIFT}
            />
          )}
        </group>
      ))}
      <Mark
        floor={floor}
        kind="check"
        color={PALETTE.check}
        radius={FOOT_RING + 0.01}
        width={0.008}
        opacity={0.95}
        growMs={0}
        pulse={CHECK_PULSE}
        animate
        settle={mated}
        renderOrder={LAYER.marker + 0.2}
      />
      <CheckLight floor={floor} mated={mated} strength={CHECK_PULSE} />
    </>
  );
};
