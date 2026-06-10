/**
 * Spectral pigment mixing via a single-constant Kubelka-Munk approximation.
 *
 * Each linear-RGB channel is treated as a narrow spectral band. A reflectance
 * R maps to an absorption/scattering ratio:
 *
 *   K/S = (1 - R)^2 / (2R)
 *
 * K/S values combine *linearly* by pigment concentration, and the mixture is
 * mapped back to reflectance with the inverse:
 *
 *   R = 1 + K/S - sqrt((K/S)^2 + 2 K/S)
 *
 * This is why blue + yellow produces a convincing green instead of grey:
 * mixing happens in absorption space, not light space. The simulation keeps
 * the entire dye field in K/S so that GPU advection/diffusion (which blends
 * texels linearly) is automatically Kubelka-Munk-correct.
 */

export type Vec3 = [number, number, number];

/** Clamp reflectance away from 0/1 so K/S stays finite and mixes remain usable. */
const R_MIN = 0.028;
const R_MAX = 0.96;

export function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function linearToSrgb(c: number): number {
  return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}

export function hexToRgb(hex: string): Vec3 {
  const h = hex.replace('#', '');
  return [
    parseInt(h.slice(0, 2), 16) / 255,
    parseInt(h.slice(2, 4), 16) / 255,
    parseInt(h.slice(4, 6), 16) / 255,
  ];
}

export function rgbToHex([r, g, b]: Vec3): string {
  const to = (c: number) =>
    Math.round(Math.max(0, Math.min(1, c)) * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${to(r)}${to(g)}${to(b)}`;
}

function reflectanceToKS(r: number): number {
  const rc = Math.min(R_MAX, Math.max(R_MIN, r));
  return ((1 - rc) * (1 - rc)) / (2 * rc);
}

function ksToReflectance(ks: number): number {
  return 1 + ks - Math.sqrt(ks * ks + 2 * ks);
}

/** sRGB hex -> K/S triple (linear-RGB bands). This is what gets splatted. */
export function hexToKS(hex: string): Vec3 {
  const [r, g, b] = hexToRgb(hex).map(srgbToLinear) as Vec3;
  return [reflectanceToKS(r), reflectanceToKS(g), reflectanceToKS(b)];
}

/** K/S triple -> sRGB hex (reflectance over an ideal white ground). */
export function ksToHex(ks: Vec3): string {
  const lin = ks.map(ksToReflectance) as Vec3;
  return rgbToHex(lin.map(linearToSrgb) as Vec3);
}

export interface PigmentPart {
  hex: string;
  /** Relative concentration; need not be normalized. */
  weight: number;
}

/** Mix pigments by concentration-weighted K/S average. */
export function mixPigments(parts: PigmentPart[]): string {
  const total = parts.reduce((sum, p) => sum + p.weight, 0);
  if (total <= 0) return '#000000';

  const mixed: Vec3 = [0, 0, 0];
  for (const part of parts) {
    const ks = hexToKS(part.hex);
    const w = part.weight / total;
    mixed[0] += ks[0] * w;
    mixed[1] += ks[1] * w;
    mixed[2] += ks[2] * w;
  }
  return ksToHex(mixed);
}
