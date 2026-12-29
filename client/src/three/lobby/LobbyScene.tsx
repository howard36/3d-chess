import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import {
  AdditiveBlending,
  BackSide,
  Color,
  MeshBasicMaterial,
  PlaneGeometry,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
} from 'three';
import type { Group, Mesh, PerspectiveCamera } from 'three';
import { prefersReducedMotion } from '../motion';
import { noRaycast } from '../noRaycast';
import { platformStack } from '../scene/mask';
import { PALETTE } from '../scene/palette';
import { Stage } from '../scene/stage';
import { BackdropCache } from '../scene/backdropCache';
import { LAYER } from '../scene/layers';
import { shared } from '../scene/dispose';
import { CoinKing, LobbyKing } from './LobbyKing';
import type { KingPair } from './LobbyKing';
import { Levels } from '../scene/plates';
import { IntroContext, lobbyHandover } from '../intro/clock';
import type { IntroClock } from '../intro/clock';
import { introPlan } from '../intro/timeline';

import { setLensShift } from '../viewOffset';
import {
  arrivalRing,
  placeRing,
  FLOOR_Y,
  KING_SCALE,
  KING_TOP,
  LOBBY_TIMING,
  lobbyPose,
  cardBeside,
  gameOpening,
  leaveVeil,
  LEAVE_GARDEN_DARK,
  leavePose,
  posePosition,
  seatX,
  entranceFrom,
  LOBBY_ENTRANCE,
  settlePose,
  LOBBY_MAX_STEP,
  lobbyStep,
} from './lobbyMotion';
import { smooth } from '../scene/ease';
import type { CameraPose, Side } from './lobbyMotion';

// The lobby: one glass platform in the night garden and the two kings on
// it. What it shows is declared by the screens over it (LobbyView); how it
// moves from one picture to the next is its own business, on r3f's clock.

type LobbyBeat = 'choose' | 'wait' | 'invited' | 'arrive' | 'leave';
export type Choice = Side | 'random';

export interface LobbyView {
  beat: LobbyBeat;
  /** The seats that are taken: their kings in material, the others in neon. */
  taken: Record<Side, boolean>;
  /** This player's seat once they have one: its king stands in a column of light. */
  mine: Side | null;
  /**
   * Something is docked under the kings (the host's invitation, the guest's
   * "Join game"): they are framed higher to leave it room. Its going (the
   * game starting, or the guest's click) eases them back down.
   */
  card?: boolean;
  /** Choosing: the king under the pointer or keyboard focus. */
  hover: Choice | null;
  /** Choosing "Random": the side the coin will land on. */
  toss: Side | null;
  /** The side this player will see the board from (where the camera leaves to). */
  seat: Side;
  /** Arriving: the seat just taken, answered by a ring of light across the glass. */
  arriving?: Side;
  onHover?: (choice: Choice | null) => void;
  onPick?: (choice: Choice) => void;
  /** Choosing "Random": the tossed coin has left the middle for its seat. */
  onGlide?: () => void;
  /** Choosing: the pick has played out (the coin landed, the light has risen). */
  onSettled?: () => void;
  /** Arriving: the free seat has filled and the moment has been held. */
  onArrived?: () => void;
  /** Leaving: the lobby's picture has faded over the game's first frame (the game's entrance may begin). */
  onReveal?: () => void;
  /** Leaving: the lobby's picture has faded out over the game. */
  onLeft?: () => void;
}

/** A lobby king's foot, with its rim's glow, from its axis (world units). */
const KING_FOOT_RADIUS = 0.3;

// --- The ring of light when a seat is taken ------------------------------------------------

const ringGeometry = shared(new PlaneGeometry(1, 1).rotateX(-Math.PI / 2));

const SeatRing = ({
  x,
  playing,
  ring = arrivalRing,
}: {
  x: number;
  playing: boolean;
  ring?: (t: number) => { radius: number; strength: number };
}) => {
  const invalidate = useThree((s) => s.invalidate);
  const mesh = useRef<Mesh>(null);
  const t = useRef(-1);
  const material = useMemo(
    () =>
      new ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
        uniforms: {
          uColor: { value: new Color(PALETTE.select) },
          uRadius: { value: 0 },
          uStrength: { value: 0 },
          uCentre: { value: [0, 0] },
        },
        vertexShader: /* glsl */ `
          varying vec2 vP;
          void main() {
            vP = (modelMatrix * vec4(position, 1.0)).xz;
            gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
          }`,
        fragmentShader: /* glsl */ `
          uniform vec3 uColor;
          uniform float uRadius;
          uniform float uStrength;
          uniform vec2 uCentre;
          varying vec2 vP;
          void main() {
            float r = length(vP - uCentre);
            float band = exp(-pow((r - uRadius) / 0.05, 2.0));
            float inner = exp(-pow((r - uRadius * 0.7) / 0.18, 2.0)) * 0.15;
            float a = (band + inner) * uStrength;
            // Only on the glass
            vec2 q = abs(vP);
            a *= 1.0 - smoothstep(2.45, 2.55, max(q.x, q.y));
            if (a < 0.002) discard;
            gl_FragColor = vec4(uColor * a, 1.0);
            #include <colorspace_fragment>
          }`,
      }),
    [],
  );
  useEffect(() => () => material.dispose(), [material]);
  useEffect(() => {
    material.uniforms.uCentre.value = [x, 0];
  }, [material, x]);
  useEffect(() => {
    if (playing) {
      t.current = 0;
      invalidate();
    }
  }, [playing, invalidate]);
  useFrame((_, delta) => {
    if (t.current < 0) return;
    t.current += lobbyStep(delta, t.current === 0);
    const { radius, strength } = ring(t.current);
    material.uniforms.uRadius.value = radius;
    material.uniforms.uStrength.value = strength;
    if (mesh.current) mesh.current.visible = strength > 0.002;
    if (strength > 0.002) invalidate();
    else t.current = -1;
  });
  return (
    <mesh
      ref={mesh}
      geometry={ringGeometry}
      material={material}
      scale={[5.2, 1, 5.2]}
      position={[0, FLOOR_Y + 0.004, 0]}
      renderOrder={LAYER.shadow}
      visible={false}
      raycast={noRaycast}
    />
  );
};

/** How bright the garden's sculptures stand behind the lobby's kings (1 in the game). */
const LOBBY_DIM = 0.22;

// --- The camera and the page's anchors ----------------------------------------------------------

const projected = new Vector3();

const LobbyRig = ({
  view,
  clock,
  anchors,
  canvasHost,
  dim,
  veil,
  glass,
  onReveal,
  onLeft,
  onGardenDark,
}: {
  view: LobbyView;
  clock: React.RefObject<{ beat: LobbyBeat; since: number }>;
  anchors: React.RefObject<HTMLElement | null>;
  canvasHost: React.RefObject<HTMLElement | null>;
  dim: React.RefObject<number>;
  /** How dark the garden is (0 to 1): a veil drawn over it, under the glass. */
  veil: React.RefObject<number>;
  /** The glass, which turns under the camera as it leaves (leavePose). */
  glass: React.RefObject<Group | null>;
  onReveal: () => void;
  onLeft: () => void;
  /** Leaving: the sculptures have gone dark. */
  onGardenDark: () => void;
}) => {
  const camera = useThree((s) => s.camera) as PerspectiveCamera;
  const size = useThree((s) => s.size);
  const invalidate = useThree((s) => s.invalidate);
  const still = useMemo(prefersReducedMotion, []);
  const from = useRef<CameraPose | null>(null);
  const current = useRef<CameraPose | null>(null);
  const left = useRef(false);
  const revealed = useRef(false);
  const darkened = useRef(false);
  const shifted = useRef(false);
  // It asked for no frame last time: this frame's delta may be a rest
  const rested = useRef(true);
  const last = useRef('');
  // The entrance: seconds since the lobby's first frame (done at once under
  // reduced motion)
  const entered = useRef(still ? Infinity : 0);
  useEffect(() => invalidate(), [size, view.beat, view.card, invalidate]);
  // Taken down mid-way, it leaves the game's entrance to run on its own
  useEffect(
    () => () => {
      lobbyHandover.t = null;
    },
    [],
  );

  useFrame((_, delta) => {
    const aspect = size.width / Math.max(size.height, 1);
    const { beat, since } = clock.current;
    // (a card is docked under the kings; the host's docks beside them in a
    // short, wide window)
    const rest = lobbyPose(
      aspect,
      !!view.card,
      beat === 'wait' && cardBeside(size.width, size.height),
    );
    let pose = rest;
    let moving = false;
    const entering = entered.current < LOBBY_ENTRANCE.camera;
    if (entering) entered.current += Math.min(delta, LOBBY_MAX_STEP);
    // From one beat's framing to the next, eased (the card coming in lifts
    // the kings); the first frame takes its place at once
    const prev = current.current;
    if (entering && beat !== 'leave') {
      // Settling in, the picture fading up from the page
      pose = settlePose(entranceFrom(rest), rest, entered.current / LOBBY_ENTRANCE.camera);
      moving = true;
    } else if (prev && beat !== 'leave' && !still) {
      const k = 1 - Math.exp(-lobbyStep(delta, rested.current) * 3.2);
      const ease = (a: number, b: number) => a + (b - a) * k;
      const eased: CameraPose = {
        target: [
          ease(prev.target[0], pose.target[0]),
          ease(prev.target[1], pose.target[1]),
          ease(prev.target[2], pose.target[2]),
        ],
        azimuth: ease(prev.azimuth, pose.azimuth),
        elevation: ease(prev.elevation, pose.elevation),
        distance: ease(prev.distance, pose.distance),
      };
      const gap =
        Math.abs(eased.target[1] - pose.target[1]) +
        Math.abs(eased.azimuth - pose.azimuth) +
        Math.abs(eased.distance - pose.distance) * 0.1;
      if (gap > 1e-4) {
        pose = eased;
        moving = true;
      }
    }
    if (beat === 'leave') {
      // Out to where the game's camera stands on its first frame, taking
      // on its lens shift as it goes: the lobby's last picture is the
      // game's first, level A's glass in the same place. One motion: it
      // draws back, turns and lifts its look on one ease, the glass turning
      // with it so it spins the same on screen for either seat, and the
      // game's entrance builds the tower on up from it under the fade
      from.current ??= current.current ?? rest;
      const opening = gameOpening(size.width, size.height, still);
      const start = still ? 0 : LOBBY_TIMING.leaveSetOff;
      const span = still ? 0.15 : LOBBY_TIMING.leaveMove;
      const k = Math.min(Math.max((since - start) / span, 0), 1);
      const leaving = leavePose(from.current, opening.pose, k);
      pose = leaving.pose;
      // The game's entrance starts under the lobby's picture as the camera
      // settles its last hair's breadth, and keeps to this moment while the
      // lobby fades off it: the tower starts up as the camera comes to rest
      const fade = still ? 0.1 : LOBBY_TIMING.leaveFade;
      const reveal = start + span - (still ? 0 : LOBBY_TIMING.leaveReveal);
      const after = since - reveal;
      lobbyHandover.t = after >= 0 && !left.current ? after : null;
      if (glass.current) glass.current.rotation.y = leaving.glass;
      const eased = leaving.settled;
      setLensShift(
        camera,
        [opening.shift[0] * eased, opening.shift[1] * eased],
        size.width,
        size.height,
      );
      shifted.current = true;
      // The lobby's garden fades to black from the moment it starts leaving,
      // its caption with it; in the dark it becomes the game's (laid out for
      // the seat, in the game's light) and fades up as the glass spins into
      // place
      const moved = (since - start) / span;
      veil.current = leaveVeil(moved);
      dim.current = darkened.current ? 1 : LOBBY_DIM;
      if (moved >= LEAVE_GARDEN_DARK && !darkened.current) {
        darkened.current = true;
        onGardenDark();
      }
      const ink = darkened.current ? '0' : (1 - veil.current).toFixed(3);
      if (anchors.current && anchors.current.style.getPropertyValue('--leave-ink') !== ink)
        anchors.current.style.setProperty('--leave-ink', ink);
      const opacity = Math.min(Math.max((reveal + fade - since) / fade, 0), 1);
      if (canvasHost.current) canvasHost.current.style.opacity = String(opacity);
      if (after >= 0 && !revealed.current) {
        revealed.current = true;
        onReveal();
      }
      if (opacity <= 0 && !left.current) {
        left.current = true;
        lobbyHandover.t = null;
        onLeft();
      }
      moving = !left.current;
    } else {
      from.current = null;
      left.current = false;
      darkened.current = false;
      revealed.current = false;
      lobbyHandover.t = null;
      if (glass.current) glass.current.rotation.y = 0;
      dim.current = LOBBY_DIM;
      veil.current = 0;
      anchors.current?.style.removeProperty('--leave-ink');
      if (shifted.current) {
        shifted.current = false;
        setLensShift(camera, [0, 0], size.width, size.height);
      }
      if (canvasHost.current)
        canvasHost.current.style.opacity = String(
          smooth(Math.min(entered.current / LOBBY_ENTRANCE.fade, 1)),
        );
    }
    current.current = pose;
    camera.position.set(...posePosition(pose));
    camera.lookAt(...pose.target);
    camera.updateMatrixWorld();

    // The seats on screen, for the page's labels and buttons
    const host = anchors.current;
    // The scene is drawing: the page's words may start their entrance (index.css)
    if (host && !host.dataset.scene) host.dataset.scene = 'on';
    if (host && beat !== 'leave') {
      const vars: string[] = [];
      for (const seat of ['white', 'coin', 'black'] as const) {
        const x = seatX(seat);
        const at = (y: number, z = 0) => {
          projected.set(x, y, z).project(camera);
          return [(projected.x * 0.5 + 0.5) * size.width, (0.5 - projected.y * 0.5) * size.height];
        };
        const [sx, foot] = at(FLOOR_Y);
        const [, head] = at(FLOOR_Y + KING_TOP * KING_SCALE + 0.08);
        // The near edge of its foot (and the rim's glow), where things hang under it
        const [, front] = at(FLOOR_Y, KING_FOOT_RADIUS);
        vars.push(`--seat-${seat}-x:${sx.toFixed(1)}px`);
        vars.push(`--seat-${seat}-front:${front.toFixed(1)}px`);
        if (seat === 'coin') vars.push(`--king-height:${(foot - head).toFixed(1)}px`);
      }
      const css = vars.join(';');
      if (css !== last.current) {
        last.current = css;
        for (const v of vars) {
          const [name, value] = v.split(':');
          host.style.setProperty(name, value);
        }
      }
    }
    rested.current = !moving;
    if (moving) invalidate();
  });
  return null;
};

// --- The veil over the garden as the lobby leaves --------------------------------------------

const veilGeometry = shared(new SphereGeometry(300, 16, 8));

/**
 * Black over the whole garden, as dark as `veil`, and under everything else:
 * a sphere round the camera, beyond the glass and the kings, drawn first of
 * the see-through things and depth-tested, so the kings (which write depth)
 * stand in front of it while the garden (which writes none) is covered.
 * Drawn once as the lobby opens, unseen, so its program is linked before
 * the leaving needs it.
 */
const GardenVeil = ({ veil }: { veil: React.RefObject<number> }) => {
  const mesh = useRef<Mesh>(null);
  const warm = useRef(true);
  const material = useMemo(
    () =>
      new MeshBasicMaterial({
        color: '#000000',
        side: BackSide,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        fog: false,
      }),
    [],
  );
  useEffect(() => () => material.dispose(), [material]);
  useFrame(({ camera }) => {
    const m = mesh.current;
    if (!m) return;
    m.position.copy(camera.position);
    material.opacity = veil.current;
    m.visible = warm.current || veil.current > 0.001;
    warm.current = false;
  });
  return (
    <mesh
      ref={mesh}
      geometry={veilGeometry}
      material={material}
      renderOrder={-1}
      frustumCulled={false}
      raycast={noRaycast}
    />
  );
};

// --- The scene ---------------------------------------------------------------------------------

export const LobbyScene = ({
  view,
  anchors,
  canvasHost,
}: {
  view: LobbyView;
  anchors: React.RefObject<HTMLElement | null>;
  canvasHost: React.RefObject<HTMLElement | null>;
}) => {
  const invalidate = useThree((s) => s.invalidate);
  const still = useMemo(prefersReducedMotion, []);
  const shade = useMemo(() => platformStack(0, 0), []);
  // The garden's sculptures, quiet behind the kings (LobbyRig raises them as it leaves)
  const dim = useRef(LOBBY_DIM);
  const glass = useRef<Group>(null);
  // The lobby's garden, laid out for White, until in the dark of leaving it
  // becomes the game's, laid out for the player's seat
  const [gardenDark, setGardenDark] = useState(false);
  if (view.beat !== 'leave' && gardenDark) setGardenDark(false);
  const garden = gardenDark ? view.seat : 'white';
  const veil = useRef(0);
  // Seconds into the current beat, on r3f's clock
  const clock = useRef({ beat: view.beat, since: 0 });
  // The coin's result once it has landed (until then the seats wait)
  const [landed, setLanded] = useState<Side | null>(null);
  if (view.toss === null && landed !== null) setLanded(null);
  const tossing = view.toss !== null && landed === null;
  // The picture shown: while the coin is in the air both seats stand open
  const taken = tossing ? { white: false, black: false } : view.taken;
  const mine = tossing ? null : view.mine;
  const settled = useRef<{ mine: Side | null; since: number; told: boolean }>({
    mine: null,
    since: 0,
    told: false,
  });
  const arrived = useRef(false);
  const callbacks = useRef(view);
  useEffect(() => {
    callbacks.current = view;
  });
  useEffect(() => invalidate(), [view, invalidate]);

  useFrame((_, delta) => {
    const dt = Math.min(delta, LOBBY_MAX_STEP);
    const c = clock.current;
    if (c.beat !== view.beat) {
      c.beat = view.beat;
      c.since = 0;
      arrived.current = false;
    } else c.since += dt;
    // The choice has played out once its king has filled and its light has come on
    const s = settled.current;
    if (s.mine !== mine) {
      s.mine = mine;
      s.since = 0;
      s.told = false;
    } else s.since += dt;
    if (view.beat === 'choose' && mine && !s.told) {
      const wait = still ? 0.2 : LOBBY_TIMING.settle;
      if (s.since >= wait) {
        s.told = true;
        callbacks.current.onSettled?.();
      } else invalidate();
    }
    if (view.beat === 'arrive' && !arrived.current) {
      const wait = still ? 0.2 : LOBBY_TIMING.fill + LOBBY_TIMING.arriveHold;
      if (c.since >= wait) {
        arrived.current = true;
        callbacks.current.onArrived?.();
      } else invalidate();
    }
  });

  const choosing = view.beat === 'choose' && !view.mine && !view.toss;
  const gone = view.beat === 'leave';
  const pick = (choice: Choice) => ({
    onOver: () => callbacks.current.onHover?.(choice),
    onOut: () => callbacks.current.onHover?.(null),
    onPick: () => callbacks.current.onPick?.(choice),
  });
  // The seat that fills on arrival answers with a ring of light, and its king
  // rises into a column of its own beside the player's: the two stand level
  // before they are taken up together
  const filling = view.beat === 'arrive' || view.beat === 'leave';
  const fills = useRef<KingPair>({ white: 0, black: 0, started: 0, both: 0 });
  const newcomer = view.beat === 'arrive' ? (view.arriving ?? null) : null;
  // A named pick: the other king fades to nothing, as the coin does, and
  // its outline comes up as the page moves on to the invitation (the coin's
  // toss keeps both outlines, flanking it)
  const veiled = (side: Side) =>
    view.beat === 'choose' && !!view.mine && !view.toss && view.mine !== side;

  return (
    <>
      {/* The garden, drawn from a copy while the camera is at rest (waiting,
          invited) */}
      <BackdropCache>
        <Stage
          orientation={garden}
          shade={gardenDark ? undefined : shade}
          dim={() => dim.current}
        />
      </BackdropCache>
      <GardenVeil veil={veil} />
      {/* The glass and all that stands on it, turned as the lobby leaves (leavePose) */}
      <group ref={glass}>
        <LobbyPlatform />
        {(['white', 'black'] as const).map((side) => (
          <LobbyKing
            key={side}
            color={side}
            enter={LOBBY_ENTRANCE.king[side]}
            x={seatX(side)}
            present={taken[side]}
            gone={gone}
            hovered={view.hover === side}
            lit={mine === side || filling}
            fills={fills}
            together={filling}
            breathing={!taken[side] && (view.beat === 'wait' || view.beat === 'invited')}
            snap={landed === side}
            veiled={veiled(side)}
            pick={choosing ? pick(side) : undefined}
          />
        ))}
        <CoinKing
          enter={LOBBY_ENTRANCE.king.coin}
          shown={view.beat === 'choose' && (!view.mine || view.toss !== null)}
          hovered={view.hover === 'random'}
          toss={view.toss}
          landX={view.toss ? seatX(view.toss) : 0}
          pick={choosing ? pick('random') : undefined}
          onGlide={() => callbacks.current.onGlide?.()}
          onLanded={setLanded}
        />
        {filling && newcomer && <SeatRing x={seatX(newcomer)} playing={filling} />}
        {/* The chosen king set down on its square (or the coin come to rest there) */}
        {view.beat === 'choose' && mine && (
          <SeatRing key={mine} x={seatX(mine)} playing ring={placeRing} />
        )}
      </group>
      <LobbyRig
        view={view}
        clock={clock}
        anchors={anchors}
        canvasHost={canvasHost}
        dim={dim}
        veil={veil}
        glass={glass}
        onReveal={() => callbacks.current.onReveal?.()}
        onLeft={() => callbacks.current.onLeft?.()}
        onGardenDark={() => setGardenDark(true)}
      />
    </>
  );
};

// --- The glass --------------------------------------------------------------------------------

/** How long the platform takes to draw itself (its edge, lines and glass). */
const PLATFORM_BUILD = LOBBY_ENTRANCE.platform.start + LOBBY_ENTRANCE.platform.duration;

/**
 * The glass the kings stand on: level A of the tower, drawing itself as the
 * game's entrance draws each level (its build clock, IntroContext) when the
 * lobby first opens. It stays as the lobby leaves: the game's tower builds
 * on up from it.
 */
const LobbyPlatform = () => {
  const invalidate = useThree((s) => s.invalidate);
  const still = useMemo(prefersReducedMotion, []);
  const clock = useMemo<IntroClock>(
    () => ({
      plan: {
        ...introPlan('full'),
        levels: { ...LOBBY_ENTRANCE.platform, step: 0 },
      },
      t: still ? PLATFORM_BUILD : 0,
    }),
    [still],
  );
  useFrame((_, delta) => {
    if (clock.t >= PLATFORM_BUILD) return;
    clock.t = Math.min(clock.t + Math.min(delta, LOBBY_MAX_STEP), PLATFORM_BUILD);
    invalidate();
  });
  return (
    <IntroContext.Provider value={clock}>
      <Levels focusLevel={null} levels={[0]} />
    </IntroContext.Provider>
  );
};
