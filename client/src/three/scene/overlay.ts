import { CustomBlending, OneFactor, ShaderMaterial, SrcAlphaFactor, ZeroFactor } from 'three';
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
