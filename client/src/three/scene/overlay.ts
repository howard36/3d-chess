import {
  CustomBlending,
  DstAlphaFactor,
  OneFactor,
  OneMinusSrcAlphaFactor,
  ShaderMaterial,
  SrcAlphaFactor,
  ZeroFactor,
} from 'three';
import type { ShaderMaterialParameters } from 'three';

/**
 * A shader material for light laid over the glass: transparent, and writing no
 * depth (it is depth-tested, so a piece still hides it).
 */
export const overlayMaterial = (params: ShaderMaterialParameters) =>
  new ShaderMaterial({ transparent: true, depthWrite: false, ...params });

/**
 * Light added to what is under it, as three.js's AdditiveBlending adds it,
 * but for the picture's alpha, which it leaves alone: what the sheets of
 * glass drawn after it are laid down by (plates.tsx's OVER).
 */
export const ADDED = {
  blending: CustomBlending,
  blendSrc: SrcAlphaFactor,
  blendDst: OneFactor,
  blendSrcAlpha: ZeroFactor,
  blendDstAlpha: OneFactor,
} as const;

/**
 * How the sheets, their edges and the marks on them go down: their light by the alpha of what is
 * under them (1 for the night, THROUGH_GLASS for a piece: grounding.ts), so
 * the frost of the levels in front veils the night and never a piece. They
 * leave that alpha as it is, for the next sheet.
 */
export const OVER = {
  transparent: true,
  depthWrite: false,
  blending: CustomBlending,
  blendSrc: DstAlphaFactor,
  blendDst: OneMinusSrcAlphaFactor,
  blendSrcAlpha: ZeroFactor,
  blendDstAlpha: OneFactor,
} as const;
