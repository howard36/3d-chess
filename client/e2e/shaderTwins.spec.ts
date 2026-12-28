import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { GLOW_GLSL, GLOW_REACH, glowProfile } from '../src/three/scene/glowProfile';
import { SHADE_AT_VERTEX, shadeAt, TOWER_SHADE } from '../src/three/scene/mask';
import { neonStrokes, STROKE_VERTEX, strokeQuad } from '../src/three/scene/neonStrokes';

// Three parts of the garden's shaders are also written in JS: the tower's
// shade (shadeAt), the glow under a sculpture (glowProfile) and the quad a
// neon stroke's segment spans (strokeQuad). The unit tests hold the JS to what
// each must look like; here the browser compiles and runs the GLSL itself,
// which must come to the same numbers, so neither can change without the other.

type P2 = [number, number];
/** The window the shaders draw to (pixels). */
const [WIDTH, HEIGHT] = [1600, 900];
const ASPECT = WIDTH / HEIGHT;

/** Runs a vertex shader, written as for three.js, and returns each vertex's gl_Position. */
const run = (
  page: Page,
  source: string,
  uniforms: Record<string, number[]>,
  attributes: Record<string, { size: number; values: number[] }>,
) =>
  page.evaluate(
    ({ source, uniforms, attributes }) => {
      const gl = document.createElement('canvas').getContext('webgl2')!;
      const program = gl.createProgram();
      const attach = (type: number, text: string) => {
        const shader = gl.createShader(type)!;
        gl.shaderSource(shader, `#version 300 es\nprecision highp float;\n${text}`);
        gl.compileShader(shader);
        const log = gl.getShaderInfoLog(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(`${log}`);
        gl.attachShader(program, shader);
      };
      // What three.js puts before a ShaderMaterial's vertex shader, as far as these use it
      attach(
        gl.VERTEX_SHADER,
        `#define attribute in
        #define varying out
        uniform mat4 projectionMatrix;
        uniform mat4 viewMatrix;
        uniform vec3 cameraPosition;
        in vec3 position;
        ${source}`,
      );
      attach(gl.FRAGMENT_SHADER, 'void main() {}');
      gl.transformFeedbackVaryings(program, ['gl_Position'], gl.SEPARATE_ATTRIBS);
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS))
        throw new Error(`${gl.getProgramInfoLog(program)}`);
      gl.useProgram(program);

      for (let i = 0; i < gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); i++) {
        const { name, type } = gl.getActiveUniform(program, i)!;
        const value = uniforms[name.replace('[0]', '')];
        if (!value) throw new Error(`no value for the uniform ${name}`);
        const at = gl.getUniformLocation(program, name);
        if (type === gl.FLOAT) gl.uniform1fv(at, value);
        else if (type === gl.FLOAT_VEC2) gl.uniform2fv(at, value);
        else if (type === gl.FLOAT_VEC3) gl.uniform3fv(at, value);
        else if (type === gl.FLOAT_MAT4) gl.uniformMatrix4fv(at, false, value);
        else throw new Error(`the uniform ${name} is of a type this doesn't set`);
      }
      for (const [name, { size, values }] of Object.entries(attributes)) {
        const at = gl.getAttribLocation(program, name);
        if (at < 0) continue;
        gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(values), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(at);
        gl.vertexAttribPointer(at, size, gl.FLOAT, false, 0, 0);
      }

      const count = attributes.position.values.length / 3;
      const out = new Float32Array(count * 4);
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, gl.createBuffer());
      gl.bufferData(gl.TRANSFORM_FEEDBACK_BUFFER, out.byteLength, gl.STREAM_READ);
      gl.enable(gl.RASTERIZER_DISCARD);
      gl.beginTransformFeedback(gl.POINTS);
      gl.drawArrays(gl.POINTS, 0, count);
      gl.endTransformFeedback();
      gl.getBufferSubData(gl.TRANSFORM_FEEDBACK_BUFFER, 0, out);
      if (gl.getError()) throw new Error('the shader did not run');
      return Array.from({ length: count }, (_, i) => [...out.subarray(i * 4, i * 4 + 4)]);
    },
    { source, uniforms, attributes },
  );

/** The value of a GLSL expression of `position` at each point. */
const valuesAt = async (
  page: Page,
  functions: string,
  expression: string,
  uniforms: Record<string, number[]>,
  points: P2[],
) => {
  const source = `${functions}\nvoid main() { gl_Position = vec4(${expression}); }`;
  const position = { size: 3, values: points.flatMap(([x, y]) => [x, y, 0]) };
  return (await run(page, source, uniforms, { position })).map(([value]) => value);
};

/** Every number of one list within `most` of the other's. */
const expectSame = (got: number[], want: number[], most: number) => {
  expect(got).toHaveLength(want.length);
  expect(Math.max(...got.map((v, i) => Math.abs(v - want[i])))).toBeLessThan(most);
};

test("the tower's shade, per pixel and per vertex, is shadeAt's", async ({ page }) => {
  // An outline as the tower's from above a corner, counterclockwise (NDC, x times the aspect)
  const outline: P2[] = [
    [-0.5, -0.4],
    [0.1, -0.6],
    [0.5, -0.3],
    [0.5, 0.4],
    [-0.1, 0.55],
    [-0.5, 0.35],
  ];
  const pixels: P2[] = [];
  for (let x = 5; x < WIDTH; x += 30) for (let y = 5; y < HEIGHT; y += 30) pixels.push([x, y]);
  // The two forms of the one function: at the pixel drawn, and at a vertex's clip position
  const perPixel = TOWER_SHADE.replaceAll('gl_FragCoord', 'position');
  const clip = 'vec4((position.xy / uShadeViewport.xy * 2.0 - 1.0) * 2.0, 0.0, 2.0)';
  // All round alike (1), and shorter below the tower (from a low camera)
  for (const below of [1, 2.6]) {
    const uniforms = {
      uHull: [...outline, outline[0]].flat(),
      uHullCount: [outline.length],
      uShadeViewport: [WIDTH, HEIGHT, ASPECT],
      uShadeBelow: [below],
    };
    const shade = pixels.map(([x, y]) =>
      shadeAt(outline, [((x / WIDTH) * 2 - 1) * ASPECT, (y / HEIGHT) * 2 - 1], below),
    );
    for (const [functions, call] of [
      [perPixel, 'towerShade()'],
      [SHADE_AT_VERTEX, `shadeOfClip(${clip})`],
    ])
      expectSame(await valuesAt(page, functions, call, uniforms, pixels), shade, 1e-4);
  }
});

test("the glow under a sculpture is glowProfile's", async ({ page }) => {
  // From its axis to past its reach
  const radii = Array.from({ length: 200 }, (_, k) => (k / 160) * GLOW_REACH);
  const points = radii.map((u): P2 => [u, 0]);
  const glow = await valuesAt(page, GLOW_GLSL, 'glow(position.x)', {}, points);
  expectSame(glow, radii.map(glowProfile), 1e-4);
});

test("a neon stroke's segments span strokeQuad's quads", async ({ page }) => {
  // An open stroke by its points on screen (pixels) and their distance from
  // the camera: nearly back on itself, a right angle, then a curve of short steps
  const line: [number, number, number][] = [
    [400, 300, 20],
    [900, 300, 30],
    [420, 330, 25],
    [900, 360, 18],
    [900, 600, 18],
    ...Array.from({ length: 12 }, (_, k): [number, number, number] => [
      900 - 60 * Math.sin(k / 6),
      610 + 60 * (1 - Math.cos(k / 6)),
      18 + k / 4,
    ]),
  ];
  const lens = 2;
  const width = 0.2;
  const stroke = neonStrokes([
    {
      at: [0, 0, 0],
      points: line.map(([x, y, far]) => [
        (((x / WIDTH) * 2 - 1) * ASPECT * far) / lens,
        (((y / HEIGHT) * 2 - 1) * far) / lens,
        -far,
      ]),
      closed: false,
      mode: 1,
    },
  ]);
  const placed = await run(
    page,
    STROKE_VERTEX(1),
    {
      projectionMatrix: [lens / ASPECT, 0, 0, 0, 0, lens, 0, 0, 0, 0, -1, -1, 0, 0, -0.2, 0],
      viewMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
      cameraPosition: [0, 0, 0],
      uShadeViewport: [WIDTH, HEIGHT, ASPECT],
      uWidth: [width],
      uMirror: [0],
      uGround: [0],
      uTurn: [1],
      uWhole: [1],
    },
    Object.fromEntries(
      Object.entries(stroke.attributes).map(([name, a]) => [
        name,
        { size: a.itemSize, values: [...a.array] },
      ]),
    ),
  );
  const corners = placed.flatMap(([x, y, , w]) => [
    (x / w / 2 + 0.5) * WIDTH,
    (y / w / 2 + 0.5) * HEIGHT,
  ]);
  const at = (k: number): P2 => {
    const [x, y] = line[Math.min(Math.max(k, 0), line.length - 1)];
    return [x, y];
  };
  const radius = (k: number) => (lens * (HEIGHT / 2) * width) / line[k][2];
  const quads = line
    .slice(1)
    .flatMap((_, k) =>
      strokeQuad(at(k - 1), at(k), at(k + 1), at(k + 2), [radius(k), radius(k + 1)]),
    );
  // (to a twentieth of a pixel)
  expectSame(corners, quads.flat(), 0.05);
});
