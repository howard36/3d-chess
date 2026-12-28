// The lint rules that stand for CLAUDE.md's (eslint.config.js): each block
// that sets a rule's list replaces an earlier block's whole list, so a new
// block or a new rule is where one would quietly stop applying. Each case is
// a line the rules must refuse, or let pass, in a file of that part.
import { ESLint } from 'eslint';

const eslint = new ESLint({ cwd: import.meta.dirname });
/** The messages of the rules that stand for CLAUDE.md's, for `code` as the file `path`. */
const refused = async (code, path) => {
  const [result] = await eslint.lintText(code, { filePath: path });
  return result.messages
    .filter((m) => /^no-restricted-/.test(m.ruleId ?? ''))
    .map((m) => m.message);
};

// (the parser and the plugins load on the first lint: seconds)
beforeAll(() => refused('', 'src/x.ts'), 60_000);

const R3F_STATE = 'window.__r3fState = null;\n';
const FOCUS = 'document.body.focus();\n';
const AUTO_FOCUS = 'export const I = () => <input autoFocus />;\n';
const SET_PIECE = 'declare const b: { setPiece: () => void };\nb.setPiece();\n';
const CANVAS = "import { Canvas } from '@react-three/fiber';\nexport const C = () => <Canvas />;\n";
const ON_DEMAND = CANVAS.replace('<Canvas />', '<Canvas frameloop="demand" />');
const SCHEMA = "import type { Move } from '../types/schema';\nexport type M = Move;\n";
const CLICK = 'export const M = () => <mesh onClick={() => {}} />;\n';

/** Where everything moves on r3f's clock: a file of each block and pattern that says so. */
const MOVING = [
  'src/three/x.tsx',
  'src/three/scene/x.tsx',
  'src/screens/GameCanvas.tsx',
  'src/screens/LearnCanvas.tsx',
  'src/screens/LandingPreview.tsx',
];

it.each([
  // [what, code, the rule's message, files where it is refused, files where it passes]
  [
    '__r3fState is the game canvas’s alone',
    R3F_STATE,
    /publishes __r3fState/,
    [
      'src/screens/Lobby.tsx',
      'src/screens/lobby/LobbyCanvas.tsx',
      'src/three/scene/x.tsx',
      'src/three/x.tsx',
      'src/lib/focus.ts',
      'src/screens/x.test.tsx',
    ],
    ['src/screens/GameCanvas.tsx'],
  ],
  [
    'focus the page moves goes through lib/focus.ts',
    FOCUS,
    /goes through lib\/focus\.ts/,
    ['src/screens/x.tsx', 'src/three/x.tsx', 'src/three/scene/x.tsx', 'src/screens/GameCanvas.tsx'],
    ['src/lib/focus.ts', 'src/screens/x.test.tsx'],
  ],
  [
    '… autoFocus too',
    AUTO_FOCUS,
    /goes through lib\/focus\.ts/,
    ['src/screens/x.tsx'],
    ['src/screens/x.test.tsx'],
  ],
  // (a bare name, a name read off an object and a constructor are refused by
  // three rules, each with a list of its own to lose: so a case for each)
  ...['setTimeout', 'requestAnimationFrame', 'window.setTimeout'].map((timer) => [
    `the scene and the canvases animate on r3f’s clock, not ${timer}()`,
    `${timer}(() => {});\n`,
    /not a timer/,
    MOVING,
    ['src/screens/x.tsx', 'src/three/x.test.tsx'],
  ]),
  ...['new Date()', 'Date.now()', 'performance.now()', 'window.performance.now()'].map((now) => [
    `… nor the wall clock, ${now}`,
    `export const t = ${now};\n`,
    /not the wall clock/,
    MOVING,
    ['src/screens/x.tsx'],
  ]),
  [
    'only the engine and the lessons set a piece',
    SET_PIECE,
    /Never mutate a board/,
    ['src/screens/x.tsx', 'src/three/x.tsx', 'src/three/scene/x.tsx'],
    ['src/engine/x.ts', 'src/game/lessons.ts', 'src/screens/x.test.tsx'],
  ],
  [
    'an app canvas renders on demand',
    CANVAS,
    /frameloop="demand"/,
    ['src/screens/GameCanvas.tsx', 'src/screens/lobby/LobbyCanvas.tsx', 'src/three/x.tsx'],
    [],
  ],
  [
    '… as these do',
    ON_DEMAND,
    /./,
    [],
    ['src/screens/GameCanvas.tsx', 'src/screens/lobby/LobbyCanvas.tsx', 'src/three/x.tsx'],
  ],
  [
    'wire types come from types/messages.ts',
    SCHEMA,
    /never the generated schema\.ts/,
    ['src/screens/x.tsx', 'src/lib/x.ts', 'src/three/scene/x.tsx'],
    ['src/types/messages.ts'],
  ],
  [
    'the scene only draws: Board.tsx takes the clicks',
    CLICK,
    /The scene only draws/,
    ['src/three/scene/x.tsx'],
    ['src/three/Board.tsx', 'src/three/scene/x.test.tsx'],
  ],
])('%s', async (_, code, message, refusedIn, passedIn) => {
  // (each refusal by its own rule: another rule's would hide a dropped one)
  for (const path of refusedIn)
    expect([path, (await refused(code, path)).some((m) => message.test(m))]).toEqual([path, true]);
  for (const path of passedIn) expect([path, await refused(code, path)]).toEqual([path, []]);
});
