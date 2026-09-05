import { describe, expect, it } from 'vitest';
import {
  CANONICAL_SKIN_LMS,
  chroma,
  divideByReference,
  linearRgbToLms,
  lmsToOkLab,
  normaliseAgainstSkin,
  okLabToLinearRgb,
  srgbToLinear,
  srgbToOkLab,
} from '../src/colour/lms';

/** A gain the illuminant might apply: warm light, so more long-wave than short. */
const WARM: readonly [number, number, number] = [1.35, 1.0, 0.72];

function gain(lms: { l: number; m: number; s: number }, k: readonly [number, number, number]) {
  return { l: lms.l * k[0], m: lms.m * k[1], s: lms.s * k[2] };
}

describe('OKLab conversions', () => {
  it('round-trips linear RGB', () => {
    for (const [r, g, b] of [
      [0.1, 0.2, 0.3],
      [0.8, 0.5, 0.2],
      [0.02, 0.02, 0.02],
    ]) {
      const lab = lmsToOkLab(linearRgbToLms(r, g, b));
      const back = okLabToLinearRgb(lab);
      expect(back.r).toBeCloseTo(r, 6);
      expect(back.g).toBeCloseTo(g, 6);
      expect(back.b).toBeCloseTo(b, 6);
    }
  });

  it('puts greys on the neutral axis', () => {
    // A grey has equal channels by definition, so its chroma is what "no
    // pigment" reads as. D7's threshold is a distance from this.
    for (const level of [0.1, 0.4, 0.9]) {
      expect(chroma(srgbToOkLab(level, level, level))).toBeLessThan(1e-6);
    }
  });
});

/**
 * The D6 correctness test.
 *
 * This is the one that matters. It demonstrates, with numbers rather than a
 * comment, why the illuminant division has to happen in LMS and why the obvious
 * OKLab subtraction does not work. If someone "simplifies" `normaliseAgainstSkin`
 * into a subtraction, this fails.
 */
describe('D6 — cancelling the illuminant', () => {
  // Two surfaces, as they would be under perfectly neutral light.
  const trueHair = linearRgbToLms(0.06, 0.045, 0.035);
  const trueSkin = linearRgbToLms(0.35, 0.24, 0.19);

  it('LMS division recovers the same answer under any illuminant', () => {
    const neutral = normaliseAgainstSkin(trueHair, trueSkin);

    for (const k of [WARM, [0.7, 1.0, 1.4] as const, [2.0, 2.0, 2.0] as const]) {
      const lit = normaliseAgainstSkin(gain(trueHair, k), gain(trueSkin, k));

      // Exact cancellation, not approximate: k divides out algebraically.
      expect(lit.L).toBeCloseTo(neutral.L, 10);
      expect(lit.a).toBeCloseTo(neutral.a, 10);
      expect(lit.b).toBeCloseTo(neutral.b, 10);
    }
  });

  it('OKLab subtraction does NOT cancel the illuminant', () => {
    // The tempting version: convert both to OKLab, subtract.
    const subtract = (hair: typeof trueHair, skin: typeof trueSkin) => {
      const h = lmsToOkLab(hair);
      const s = lmsToOkLab(skin);
      return { L: h.L - s.L, a: h.a - s.a, b: h.b - s.b };
    };

    const neutral = subtract(trueHair, trueSkin);
    const lit = subtract(gain(trueHair, WARM), gain(trueSkin, WARM));

    // A uniform gain leaves a k^(1/3) factor behind. Under a 2x gain that is a
    // 26% error in every channel, and under WARM it also skews a and b, which
    // is precisely the chroma D7 thresholds on.
    const uniform = 2.0;
    const scaled = subtract(gain(trueHair, [uniform, uniform, uniform]), gain(trueSkin, [uniform, uniform, uniform]));
    expect(scaled.L / neutral.L).toBeCloseTo(Math.cbrt(uniform), 6);

    // And the non-uniform case moves the measurement off its true value
    // entirely. This assertion exists to fail if anyone swaps the ratio for a
    // subtraction: the whole point is that this number should not move.
    const shift = Math.hypot(lit.a - neutral.a, lit.b - neutral.b);
    expect(shift).toBeGreaterThan(0.005);
  });

  it('reads neutral hair as neutral, under warm light', () => {
    // Dividing by skin also divides out skin's own colour, so without the
    // canonical multiply a grey would come back as skin's inverse — strongly
    // blue. D7 no longer states a verdict (ADR 0005), which does not retire this
    // property: a grey reading measured as blue is wrong wherever it is used,
    // and it still feeds D9's window and every diagnostic these ADRs rest on.
    // Skin is at the canonical value here to isolate the mechanism from the
    // deviation residual, which is measured separately below.
    const greyHair = linearRgbToLms(0.42, 0.42, 0.42);

    const measured = normaliseAgainstSkin(gain(greyHair, WARM), gain(CANONICAL_SKIN_LMS, WARM));

    // 1e-6 rather than exactly zero: the cube roots and two matrix products
    // leave float residue around 1e-8. Anything at that scale is neutral by any
    // measure D7 could apply.
    expect(chroma(measured)).toBeLessThan(1e-6);
  });

  it('separates two subjects that share a room', () => {
    // The recorded failure, reconstructed. SPEC section 4: a dark-haired and a
    // grey-haired subject both measured as #96796d / #97796d — one unit apart
    // in one channel — because the illuminant dominated the reading.
    const darkHair = linearRgbToLms(0.05, 0.042, 0.036);
    const greyHair = linearRgbToLms(0.42, 0.42, 0.42);
    const skin = gain(CANONICAL_SKIN_LMS, WARM);

    const dark = normaliseAgainstSkin(gain(darkHair, WARM), skin);
    const grey = normaliseAgainstSkin(gain(greyHair, WARM), skin);

    // Grey lands on the neutral axis, dark hair does not, and they are far
    // apart in lightness. Under the old absolute measurement these two
    // collapsed onto the same value.
    expect(chroma(grey)).toBeLessThan(chroma(dark));
    expect(Math.abs(grey.L - dark.L)).toBeGreaterThan(0.1);
  });

  it('leaks the subject skin deviation, mostly into L rather than chroma', () => {
    // The known limitation, pinned with a number rather than left as prose.
    // Skin two stops darker than canonical, same chromaticity direction: the
    // reported lightness moves a lot, the reported chroma barely at all.
    //
    // This is what makes the error tolerable for D7 (a chroma threshold) and
    // why it must not be used as an absolute lightness claim about anyone.
    const hair = linearRgbToLms(0.2, 0.16, 0.13);
    const darker = { l: CANONICAL_SKIN_LMS.l * 0.4, m: CANONICAL_SKIN_LMS.m * 0.4, s: CANONICAL_SKIN_LMS.s * 0.4 };

    const atCanonical = normaliseAgainstSkin(hair, CANONICAL_SKIN_LMS);
    const atDarker = normaliseAgainstSkin(hair, darker);

    const chromaShift = Math.abs(chroma(atDarker) - chroma(atCanonical));
    const lightnessShift = Math.abs(atDarker.L - atCanonical.L);

    // The ratio is the claim; the absolute is only here to show the L shift is
    // large enough to matter. A 2.5x skin darkening moves reported lightness by
    // ~0.20 and reported chroma by well under half that.
    expect(lightnessShift).toBeGreaterThan(0.15);
    expect(chromaShift).toBeLessThan(lightnessShift / 2);
  });
});

describe('guards', () => {
  it('does not produce Infinity for a black reference', () => {
    const result = divideByReference(linearRgbToLms(0.5, 0.5, 0.5), { l: 0, m: 0, s: 0 });
    expect(Number.isFinite(result.l)).toBe(true);
    expect(Number.isFinite(result.m)).toBe(true);
    expect(Number.isFinite(result.s)).toBe(true);
  });

  it('matches the sRGB transfer function at the segment boundary', () => {
    expect(srgbToLinear(0.04045)).toBeCloseTo(0.04045 / 12.92, 9);
  });
});
