import React from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { Spherical } from 'three';
import { useTouchSafeControls } from './useTouchSafeControls';
import type { OrbitPointerState } from './useTouchSafeControls';

interface CameraControlsProps {
  /** Polar-angle limits in radians (0 is straight overhead); three's defaults without them. */
  minPolarAngle?: number;
  maxPolarAngle?: number;
}

/** OrbitControls' listeners for the Control key (r186), not public API. */
type ControlKey = Record<'_interceptControlDown' | '_interceptControlUp', EventListener>;

/**
 * The game's camera control: the player turns the view about the board's
 * centre and zooms, nothing else. Pan is off everywhere (right-drag,
 * two-finger drag, keys), so the orbit target never leaves the centre; two
 * fingers only pinch. FitCameraToBoard sets the zoom limits.
 *
 * This is three's own OrbitControls, not drei's (which wraps three-stdlib's
 * copy): three's keeps its pointer bookkeeping on the instance, where
 * useTouchSafeControls can mend it when a browser loses a finger's pointer-up,
 * and it captures the pointer, so a finger's up and cancel reach it wherever
 * the finger goes. Otherwise it behaves as drei's did: damped, updated every
 * frame, redrawing the demand-driven canvas when the view moves, and
 * registered as the default controls (drei's makeDefault), which
 * FitCameraToBoard, the scene and scripts/showcase.mjs read.
 */
export function CameraControls({
  minPolarAngle = 0,
  maxPolarAngle = Math.PI,
}: CameraControlsProps) {
  const camera = useThree((s) => s.camera);
  const gl = useThree((s) => s.gl);
  // r3f's event wrapper round the canvas, as drei connects to
  const connected = useThree((s) => s.events.connected) as HTMLElement | null | undefined;
  const invalidate = useThree((s) => s.invalidate);
  const set = useThree((s) => s.set);
  const get = useThree((s) => s.get);
  const element = connected ?? gl.domElement;

  const controls = React.useMemo(() => {
    const c = new OrbitControls(camera);
    c.enablePan = false;
    c.enableDamping = true;
    return c;
  }, [camera]);

  React.useEffect(() => {
    controls.minPolarAngle = minPolarAngle;
    controls.maxPolarAngle = maxPolarAngle;
    controls.update();
    invalidate();
  }, [controls, minPolarAngle, maxPolarAngle, invalidate]);

  useFrame(() => {
    // Damped, a turn eases out; once a frame's step is too small to see
    // (update reports no change), the ease ends there, so the camera holds
    // exactly still between frames drawn for other reasons, rather than
    // creeping on by a fraction of a pixel in each (the garden's copy,
    // scene/backdropCache.tsx, needs it still)
    if (controls.enabled && !controls.update()) {
      (controls as unknown as { _sphericalDelta: Spherical })._sphericalDelta.set(0, 0, 0);
    }
  }, -1);

  React.useEffect(() => {
    controls.connect(element);
    // three.js listens for the Control key on the element's document, and
    // looks for that document again to stop: by the time a canvas's effects
    // are cleaned up it is off the page, so the search ends at its own
    // wrapper and the listener would stay, holding the canvas in memory
    const page = element.getRootNode();
    const { _interceptControlDown, _interceptControlUp } = controls as unknown as ControlKey;
    return () => {
      controls.disconnect();
      page.removeEventListener('keydown', _interceptControlDown, true);
      page.removeEventListener('keyup', _interceptControlUp, true);
    };
  }, [controls, element]);

  useTouchSafeControls(controls as unknown as OrbitPointerState, element);

  React.useEffect(() => {
    const redraw = () => invalidate();
    controls.addEventListener('change', redraw);
    return () => controls.removeEventListener('change', redraw);
  }, [controls, invalidate]);

  React.useEffect(() => {
    const previous = get().controls;
    set({ controls });
    return () => set({ controls: previous });
  }, [controls, get, set]);

  return null;
}
