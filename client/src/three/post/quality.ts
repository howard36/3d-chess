import type { WebGLRenderer } from 'three';

// What the post pipeline spares a machine with no GPU of its own to speak of.
// The picture is the same everywhere; two things that only a GPU with time to
// spare can give are left out in software rendering (a browser with no GPU, CI's
// runners), where a frame takes hundreds of milliseconds: motion blur between
// frames that far apart, and the pictures that refine a board at rest.

/** The software renderers browsers fall back to. */
const SOFTWARE = /swiftshader|llvmpipe|softpipe|software|basic render/i;

export const isSoftwareRenderer = (name: string) => SOFTWARE.test(name);

/** The GPUs that draw a picture tile by tile: phones' and tablets', and Apple's own. */
const TILED = /adreno|mali|immortalis|powervr|xclipse|videocore|apple/i;

export const isTiledGpu = (name: string) => TILED.test(name);

const names = new WeakMap<object, string>();

/** What the renderer draws on, as the browser names it (asked once: '' where it won't say). */
const gpuOf = (gl: Pick<WebGLRenderer, 'getContext'>) => {
  const known = names.get(gl);
  if (known !== undefined) return known;
  const context = gl.getContext();
  const info = context.getExtension?.('WEBGL_debug_renderer_info');
  const name = info ? String(context.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
  names.set(gl, name);
  return name;
};

/** Dev: `?fx=full` in the address asks for every effect however slow, to look at them anywhere. */
export const everyEffect = () =>
  import.meta.env.DEV && new URLSearchParams(location.search).get('fx') === 'full';

/** Whether the renderer draws on a real GPU (or is taken to: everyEffect). */
export const hasFastGpu = (gl: Pick<WebGLRenderer, 'getContext'>) =>
  everyEffect() || !isSoftwareRenderer(gpuOf(gl));

/** Whether the renderer draws by tiles (or is taken to: everyEffect). */
export const drawsByTiles = (gl: Pick<WebGLRenderer, 'getContext'>) =>
  everyEffect() || isTiledGpu(gpuOf(gl));
