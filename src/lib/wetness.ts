/**
 * Wetness field configuration.
 *
 * The wetness field is a per-pixel scalar (0 = bone dry, 1 = saturated) that
 * lives on the GPU alongside velocity and dye. It is *the* mechanic of the
 * medium: local wetness gates pigment mobility, scales diffusion, and selects
 * between wet/dry velocity dissipation. The actual per-tick update happens in
 * `wetness.frag`; this module owns the tuning surface and documents intent.
 */

export interface WetnessParams {
  /**
   * Base decay rate in fraction-of-saturation per second.
   * ~0.015 means a fully wet region air-dries in roughly a minute,
   * modulated ±40% by low-frequency paper noise (see wetness.frag).
   */
  dryingSpeed: number;
  /**
   * Capillary creep rate (per second). Moisture wicks from a wetter
   * neighbourhood into drier texels, channelled by static paper-fibre noise,
   * so wet fronts advance as ragged filaments instead of smooth circles.
   * This is what produces the branching/striated bleed edges.
   */
  capillarySpread: number;
  /** Wetness deposited under a paint stroke (pigment carries moisture). */
  brushWetness: number;
  /** Wetness deposited by the dedicated water tool. */
  waterToolWetness: number;
  /** Radius multiplier of the water tool relative to the paint brush. */
  waterToolRadiusScale: number;
}

export const DEFAULT_WETNESS: WetnessParams = {
  dryingSpeed: 0.016,
  capillarySpread: 0.9,
  brushWetness: 0.4,
  waterToolWetness: 0.65,
  waterToolRadiusScale: 1.6,
};

/** Mixer wells never dry — they are standing pools. */
export const MIXER_WETNESS: WetnessParams = {
  ...DEFAULT_WETNESS,
  dryingSpeed: 0,
};
