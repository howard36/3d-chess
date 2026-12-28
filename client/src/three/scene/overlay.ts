import {
  CustomBlending,
  OneFactor,
  OneMinusSrcAlphaFactor,
  ShaderMaterial,
  SrcAlphaFactor,
} from 'three';
import type { ShaderMaterialParameters } from 'three';

/**
 * A shader material for light laid over the glass: transparent, and writing no
 * depth (it is depth-tested, so a piece still hides it).
 */
export const overlayMaterial = (params: ShaderMaterialParameters) =>
  new ShaderMaterial({ transparent: true, depthWrite: false, ...params });

/**
 * Blended like anything see-through, but in three.js's opaque list, which is
 * drawn first: for what lies beneath the pieces (the boards, the light under
 * a piece). Drawn in the order of its renderOrder, below zero, it covers what
 * was drawn before it and never a piece.
 */
export const BENEATH = {
  transparent: false,
  depthWrite: false,
  blending: CustomBlending,
  blendSrc: SrcAlphaFactor,
  blendDst: OneMinusSrcAlphaFactor,
  blendSrcAlpha: OneFactor,
  blendDstAlpha: OneMinusSrcAlphaFactor,
} as const;
