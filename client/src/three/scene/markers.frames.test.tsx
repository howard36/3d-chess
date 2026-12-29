import { describe, expect, it, vi } from 'vitest';
import React from 'react';
import ReactThreeTestRenderer from '@react-three/test-renderer';
import { useThree } from '@react-three/fiber';
import { PieceType } from '../../engine/pieces';
import { Better, Quiet } from './markers';
import { PieceBody } from './pieces';

vi.mock('./textures', async (actual) => {
  const { Texture } = await import('three');
  return { ...(await actual()), dotTexture: () => new Texture() };
});

// A mark asks for a frame when what it draws changes, and only then: the
// board renders for things no mark shows (a move on its way to the server,
// the pointer crossing plain cells), and each frame is a whole scene drawn.

describe('a mark', () => {
  it('asks for a frame when it changes, not when its parent renders again', async () => {
    const invalidate = vi.fn();
    const Probe = () => {
      const get = useThree((s) => s.get);
      React.useLayoutEffect(() => {
        get().set({ invalidate });
      }, [get]);
      return null;
    };
    const at = (hovered: boolean) => (
      <>
        <Probe />
        {/* A fresh floor array each render, as Board hands it */}
        <Quiet floor={[1, 0.5, -1]} hovered={hovered} />
      </>
    );
    const r = await ReactThreeTestRenderer.create(at(false));
    invalidate.mockClear();
    await r.update(at(false));
    expect(invalidate).not.toHaveBeenCalled();
    await r.update(at(true));
    expect(invalidate).toHaveBeenCalled();
  });

  it('the better move asks for none once drawn: a still mark', async () => {
    const invalidate = vi.fn();
    const Probe = () => {
      const get = useThree((s) => s.get);
      React.useLayoutEffect(() => {
        get().set({ invalidate });
      }, [get]);
      return null;
    };
    // Fresh floors each render, as Board hands them
    const view = () => (
      <>
        <Probe />
        <Better from={{ floor: [1, 0.5, -1] }} to={{ floor: [0, 0.5, -1] }} />
      </>
    );
    const r = await ReactThreeTestRenderer.create(view());
    await ReactThreeTestRenderer.act(async () => {
      await r.advanceFrames(30, 0.016);
    });
    invalidate.mockClear();
    await ReactThreeTestRenderer.act(async () => {
      await r.advanceFrames(30, 0.016);
    });
    await r.update(view());
    expect(invalidate).not.toHaveBeenCalled();
    expect(r.scene.findAll((n) => n.props.name === 'better-move')).toHaveLength(1);
  });

  it('a piece held without motion asks for none once it is up', async () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('reduce') }));
    const invalidate = vi.fn();
    const Probe = () => {
      const get = useThree((s) => s.get);
      React.useLayoutEffect(() => {
        get().set({ invalidate });
      }, [get]);
      return null;
    };
    const r = await ReactThreeTestRenderer.create(
      <>
        <Probe />
        <PieceBody
          type={PieceType.Queen}
          color="white"
          level={2}
          hovered={false}
          inCheck={false}
          selected
        />
      </>,
    );
    await ReactThreeTestRenderer.act(async () => {
      await r.advanceFrames(60, 0.016);
    });
    invalidate.mockClear();
    await ReactThreeTestRenderer.act(async () => {
      await r.advanceFrames(30, 0.016);
    });
    expect(invalidate).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
