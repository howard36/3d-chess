import type { WebGLRenderer } from 'three';

// What the post pipeline spares a machine with no GPU of its own to speak of.
// The picture is the same everywhere; two things that only a GPU with time to
// spare can give are left out in software rendering (a browser with no GPU, CI's
// runners), where a frame takes hundreds of milliseconds: motion blur between
// frames that far apart, and the pictures that refine a board at rest.

/** The software renderers browsers fall back to. */
const SOFTWARE = /swiftshader|llvmpipe|softpipe|software|basic render/i;

export const isSoftwareRenderer = (name: string) => SOFTWARE.test(name);

const fast = new WeakMap<object, boolean>();

/** Dev: `?fx=full` in the address asks for every effect however slow, to look at them anywhere. */
export const everyEffect = () =>
  import.meta.env.DEV && new URLSearchParams(location.search).get('fx') === 'full';

/** Whether the renderer draws on a real GPU (or is taken to: everyEffect). */
export const hasFastGpu = (gl: Pick<WebGLRenderer, 'getContext'>) => {
  const known = fast.get(gl);
  if (known !== undefined) return known;
  const context = gl.getContext();
  const info = context.getExtension?.('WEBGL_debug_renderer_info');
  const name = info ? String(context.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
  const answer = everyEffect() || !isSoftwareRenderer(name);
  fast.set(gl, answer);
  return answer;
};
