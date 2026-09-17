import { describe, expect, it } from 'vitest';
import { readColour } from '../src/colour/measure';
import { CANONICAL_SKIN_LMS } from '../src/colour/lms';
import type { SampleSet } from '../src/pipeline/colourSampler';

/**
 * SPEC section 8 step 2: the window fit compares RAW sample lightness against
 * the raw render window, the comparison the shader makes.
 *
 * Before the fix it compared D6-normalised samples, so the same hair against the
 * same window clamped differently depending on the skin it was divided by --
 * internally consistent against a normalised window, and wrong about the
 * render.
 */

const GRID = 32;

/** A full grid of valid samples, one linear LMS per slot. */
function sampleSet(level: (slot: number) => { l: number; m: number; s: number }): SampleSet {
  const data = new Float32Array(GRID * GRID * 4);
  for (let slot = 0; slot < GRID * GRID; slot++) {
    const lms = level(slot);
    data.set([lms.l, lms.m, lms.s, 1], slot * 4);
  }
  return { data, grid: GRID, region: { x0: 0.2, y0: 0.2, x1: 0.8, y1: 0.8 }, valid: GRID * GRID, faceMap: null };
}

/** Neutral hair from very dark to mid, a different level in every slot. */
const hair = sampleSet((slot) => {
  const v = 0.005 + (0.25 * slot) / (GRID * GRID);
  return { l: v, m: v, s: v };
});

const skinAt = (k: number): SampleSet =>
  sampleSet(() => ({
    l: CANONICAL_SKIN_LMS.l * k,
    m: CANONICAL_SKIN_LMS.m * k,
    s: CANONICAL_SKIN_LMS.s * k,
  }));

describe('window fit (SPEC section 8, step 2)', () => {
  it('measures raw samples against the raw window, whatever the skin', () => {
    const dark = readColour(hair, skinAt(0.4));
    const light = readColour(hair, skinAt(1.6));
    expect(dark).not.toBeNull();
    expect(light).not.toBeNull();
    if (dark === null || light === null) return;

    // The raw window does not depend on the skin; the normalised one does.
    expect(dark.rawWindow).toEqual(light.rawWindow);
    expect(dark.hair?.lightnessLow).not.toBeCloseTo(light.hair?.lightnessLow ?? 0, 2);

    const window = dark.rawWindow;
    const fitDark = readColour(hair, skinAt(0.4), window)?.window;
    const fitLight = readColour(hair, skinAt(1.6), window)?.window;
    expect(fitDark).toBeDefined();
    expect(fitLight).toBeDefined();

    // Same raw samples against the same raw window: same clamp, any skin.
    expect(fitDark?.belowFraction).toBe(fitLight?.belowFraction);
    expect(fitDark?.aboveFraction).toBe(fitLight?.aboveFraction);
    // p5-p95 of the samples themselves, so about 5% falls past each edge.
    expect(fitDark?.belowFraction).toBeGreaterThan(0.03);
    expect(fitDark?.belowFraction).toBeLessThan(0.07);
    expect(fitDark?.aboveFraction).toBeGreaterThan(0.03);
    expect(fitDark?.aboveFraction).toBeLessThan(0.07);
    // Side percentiles are in the window's own space.
    expect(fitDark?.leftP50).toBeGreaterThan(window.low);
    expect(fitDark?.rightP50).toBeLessThan(window.high);
  });
});
