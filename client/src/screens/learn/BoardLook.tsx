import React from 'react';
import { getLook, LOOK, LOOK_RANGE, onLook, setLook } from '../../three/scene/look';
import type { Look } from '../../three/scene/look';

// The sliders over the tower's look (three/scene/look.ts), in the lesson
// card's place: what they set shows on the board as they move, and is kept
// for this browser's games.

const SLIDERS: readonly { key: keyof Look; label: string }[] = [
  { key: 'boards', label: 'Board transparency' },
  { key: 'pieces', label: 'Piece visibility' },
  { key: 'checker', label: 'Checker contrast' },
  { key: 'lines', label: 'Grid lines' },
  { key: 'squares', label: 'Square under a piece' },
];

const percent = (v: number) => Math.round(v * 100);

/** The look in words, to paste to someone: "Board transparency 50, …". */
const inWords = (look: Look) =>
  SLIDERS.map(({ key, label }) => `${label} ${percent(look[key])}`).join(', ');

/** How long "Copied" stands on the button. */
const COPIED_MS = 1800;

export const BoardLook = () => {
  const look = React.useSyncExternalStore(onLook, getLook);
  const [copied, setCopied] = React.useState<boolean | null>(null);
  React.useEffect(() => {
    if (copied === null) return;
    const timer = window.setTimeout(() => setCopied(null), COPIED_MS);
    return () => window.clearTimeout(timer);
  }, [copied]);
  const copy = () =>
    navigator.clipboard.writeText(inWords(look)).then(
      () => setCopied(true),
      () => setCopied(false),
    );
  const changed = SLIDERS.some(({ key }) => look[key] !== LOOK[key]);
  return (
    <section className="learn-card learn-look hud-glass" aria-labelledby="look-title">
      <div className="learn-head">
        <h1 id="look-title">Look</h1>
      </div>
      <div className="learn-sliders">
        {SLIDERS.map(({ key, label }) => (
          <label key={key} className="learn-slider">
            <span>{label}</span>
            <output>{percent(look[key])}</output>
            <input
              type="range"
              aria-label={label}
              min={percent(LOOK_RANGE[key][0])}
              max={percent(LOOK_RANGE[key][1])}
              value={percent(look[key])}
              onChange={(e) => setLook({ [key]: Number(e.target.value) / 100 })}
            />
          </label>
        ))}
      </div>
      <div className="learn-foot">
        {changed && (
          <button className="button-link" onClick={() => setLook(LOOK)}>
            <span className="caps">Reset</span>
          </button>
        )}
        {!!navigator.clipboard && (
          <button className="button-secondary button-small" onClick={copy}>
            <span className="caps">
              {copied === null ? 'Copy values' : copied ? 'Copied ✓' : 'Copy failed'}
            </span>
          </button>
        )}
      </div>
    </section>
  );
};
