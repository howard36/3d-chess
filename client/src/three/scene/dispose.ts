import { useEffect } from 'react';
import type { BufferGeometry, Material, Texture } from 'three';

/**
 * Frees GPU resources built once with useMemo (geometries, materials) when
 * the component goes. `parts` must be the memoised object itself, so the
 * effect runs once.
 */
export const useDisposeOnUnmount = (parts: Record<string, { dispose(): void }>) =>
  useEffect(() => () => Object.values(parts).forEach((p) => p.dispose()), [parts]);

const noListener = () => {};

/**
 * Marks a geometry, material or texture made once for the page, drawn by one
 * canvas after another and never disposed. three.js's renderer listens for
 * the 'dispose' of everything it draws with (or compiles), and the listener
 * holds the renderer: on a resource that is never disposed it would keep
 * every canvas the page has taken down, and its WebGL context, in memory.
 * Nothing disposes these, so nothing needs to listen.
 */
export const shared = <T extends BufferGeometry | Material | Texture>(resource: T): T => {
  resource.addEventListener = noListener;
  return resource;
};
