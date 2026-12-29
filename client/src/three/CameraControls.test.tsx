import { afterEach, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { PerspectiveCamera } from 'three';

const r3f = vi.hoisted(() => ({ state: {} as Record<string, unknown> }));
vi.mock('@react-three/fiber', () => ({
  useThree: (pick: (s: object) => unknown) => pick(r3f.state),
  useFrame: () => {},
}));

import { CameraControls } from './CameraControls';

afterEach(() => vi.restoreAllMocks());

it('stops listening to the page once its canvas has left it', () => {
  const canvas = document.body.appendChild(document.createElement('div'));
  r3f.state = {
    camera: new PerspectiveCamera(),
    events: { connected: canvas },
    gl: { domElement: canvas },
    invalidate: () => {},
    set: () => {},
    get: () => r3f.state,
  };
  // The page's listeners, by type
  const listening = new Map<unknown, string>();
  const add = document.addEventListener.bind(document);
  const remove = document.removeEventListener.bind(document);
  vi.spyOn(document, 'addEventListener').mockImplementation((type, listener, options) => {
    if (type.startsWith('key')) listening.set(listener, type);
    add(type, listener, options);
  });
  vi.spyOn(document, 'removeEventListener').mockImplementation((type, listener, options) => {
    listening.delete(listener);
    remove(type, listener, options);
  });
  const view = render(<CameraControls />);
  // Control held as the player leaves: its key-up is listened for too
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Control' }));
  expect([...listening.values()]).toEqual(['keydown', 'keyup']);
  // r3f cleans a canvas's scene up only after React has taken it off the page
  canvas.remove();
  view.unmount();
  expect([...listening.values()]).toEqual([]);
});
