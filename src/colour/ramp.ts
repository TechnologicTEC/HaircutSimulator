/**
 * D9 — the colour ramp a recolour maps hair onto.
 *
 * The rejected approach was rotating the existing chroma vector towards a
 * target hue. It failed at both ends of the range: grey and near-black hair
 * have near-zero chroma, and rotating a zero-length vector leaves it zero, so
 * the hue slider did nothing on either subject (SPEC section 4). Setting chroma
 * from the target instead works regardless of what the hair started with.
 *
 * A single flat colour would look like paint. Real hair reads as hair because
 * its lightness varies strand to strand, and that variation carries the shine
 * and the depth. So the target is a **ramp** rather than a colour: dark strands
 * take the lowlight end, bright strands take the highlight end, and the
 * per-pixel position along the ramp comes from that pixel's own lightness.
 *
 * The ramp is built on the CPU and uploaded as a 64-entry lookup texture. It
 * changes when the user picks a different colour and at no other time — see
 * the note on the boundary in recolour.frag.
 */

import { okLabToLinearRgb } from './lms';
import type { OkLab } from './lms';

export interface HairTarget {
  readonly id: string;
  readonly name: string;
  /** OKLab hue angle in degrees. Meaningless where chroma is ~0, e.g. platinum. */
  readonly hueDeg: number;
  /** Peak chroma, at the bright end of the ramp. */
  readonly chroma: number;
  readonly lightnessLow: number;
  readonly lightnessHigh: number;
}

/**
 * Starting presets. These are eyeball values and expected to be tuned by
 * looking at them, which is the only way this particular thing can be judged —
 * the instruments can confirm the chroma was set, not that the result reads as
 * hair.
 *
 * Revised once from live viewing: silver and platinum read as neon rather than
 * hair and came down substantially in lightness, with a little chroma added
 * because a near-zero-chroma bright ramp is what looked artificial; jet was too
 * black and came up. Nobody's hair, dyed included, reaches the lightness the
 * first values used.
 */
export const HAIR_TARGETS: readonly HairTarget[] = [
  { id: 'jet', name: 'Jet black', hueDeg: 70, chroma: 0.02, lightnessLow: 0.23, lightnessHigh: 0.41 },
  { id: 'darkbrown', name: 'Dark brown', hueDeg: 64, chroma: 0.05, lightnessLow: 0.26, lightnessHigh: 0.47 },
  { id: 'chestnut', name: 'Chestnut', hueDeg: 54, chroma: 0.075, lightnessLow: 0.34, lightnessHigh: 0.57 },
  { id: 'auburn', name: 'Auburn', hueDeg: 40, chroma: 0.11, lightnessLow: 0.34, lightnessHigh: 0.6 },
  { id: 'darkblonde', name: 'Dark blonde', hueDeg: 76, chroma: 0.08, lightnessLow: 0.46, lightnessHigh: 0.71 },
  { id: 'blonde', name: 'Blonde', hueDeg: 82, chroma: 0.1, lightnessLow: 0.6, lightnessHigh: 0.86 },
  { id: 'platinum', name: 'Platinum', hueDeg: 88, chroma: 0.032, lightnessLow: 0.6, lightnessHigh: 0.79 },
  { id: 'silver', name: 'Silver', hueDeg: 250, chroma: 0.016, lightnessLow: 0.46, lightnessHigh: 0.68 },
];

export const RAMP_SIZE = 64;

/**
 * Chroma as a fraction of the target's peak, at ramp position `t`.
 *
 * Two effects, both of which hair actually does:
 *
 *   - Chroma rises with lightness. This is D9's "scaled by per-pixel
 *     lightness": a strand in shadow shows less of its colour than one in
 *     light, and forcing full chroma into the lowlights is what makes a
 *     recolour look painted on.
 *   - Chroma falls again at the very top. The brightest pixels on hair are
 *     specular highlights, which are the colour of the light rather than the
 *     colour of the hair. Holding full chroma there makes highlights look like
 *     dyed plastic.
 */
export function chromaScaleAt(t: number): number {
  const rising = 0.3 + 0.7 * t;
  const specular = t <= 0.85 ? 0 : (t - 0.85) / 0.15;
  return rising * (1 - 0.45 * specular * specular);
}

/** One ramp entry as OKLab. Exposed for tests and for showing swatches. */
export function rampEntry(target: HairTarget, t: number): OkLab {
  const L = target.lightnessLow + (target.lightnessHigh - target.lightnessLow) * t;
  const chroma = target.chroma * chromaScaleAt(t);
  const radians = (target.hueDeg * Math.PI) / 180;
  return { L, a: chroma * Math.cos(radians), b: chroma * Math.sin(radians) };
}

/**
 * The ramp as a texture payload: RAMP_SIZE entries of OKLab, RGBA32F.
 *
 * OKLab rather than RGB, so the shader interpolates in the space the values
 * mean something in and does one conversion at the end.
 */
export function buildRamp(target: HairTarget): Float32Array {
  const data = new Float32Array(RAMP_SIZE * 4);
  for (let i = 0; i < RAMP_SIZE; i++) {
    const { L, a, b } = rampEntry(target, i / (RAMP_SIZE - 1));
    data[i * 4] = L;
    data[i * 4 + 1] = a;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = 1;
  }
  return data;
}

/** Hex for a swatch. Display only — never a measurement, and never asserted on. */
export function swatchHex(target: HairTarget, t = 0.62): string {
  const { r, g, b } = okLabToLinearRgb(rampEntry(target, t));
  const encode = (channel: number): string => {
    const clamped = Math.min(1, Math.max(0, channel));
    const srgb = clamped <= 0.0031308 ? clamped * 12.92 : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
    return Math.round(srgb * 255)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${encode(r)}${encode(g)}${encode(b)}`;
}

/**
 * The lightness window the recolour maps from, widened if it is too narrow.
 *
 * `[p5, p95]` of the measured hair comes from the D8 samples. On hair with
 * little tonal variation that window can be very tight, and stretching a full
 * ramp across it amplifies sensor noise into visible banding — every scrap of
 * shadow becomes a lowlight and every scrap of shine a highlight. Widening
 * around the midpoint costs some contrast and avoids that.
 */
export const MIN_LIGHTNESS_RANGE = 0.09;

/**
 * Ramp position for a pixel at lightness `L`, given the render window.
 *
 * The exact arithmetic the shader performs, shared so the mapping most likely
 * to look wrong can be tested without a GPU.
 *
 * The clamp is known to be wrong and is retained on purpose. Measured against
 * the smoothed window the shader actually uses, it pins 60% of samples on one
 * fixture and 86% of one side of a head to a single ramp entry, which renders
 * as a flat blob (SPEC section 4.4). The fix is a soft knee that compresses the
 * tails instead — but the window is misaligned because the measurement behind
 * it is unstable (ADR 0003), so the cause is being fixed first. A mitigation
 * landing before that would make the improvement unattributable, and the knee
 * would need retuning against a stable window anyway.
 */
export function rampPosition(L: number, low: number, high: number): number {
  const u = (L - low) / Math.max(high - low, 1e-4);
  return Math.min(1, Math.max(0, u));
}

export function usableRange(low: number, high: number): { low: number; high: number } {
  const span = high - low;
  if (span >= MIN_LIGHTNESS_RANGE) return { low, high };
  const middle = (low + high) / 2;
  return { low: middle - MIN_LIGHTNESS_RANGE / 2, high: middle + MIN_LIGHTNESS_RANGE / 2 };
}
