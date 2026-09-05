import { describe, expect, it } from 'vitest';
import { chroma } from '../src/colour/lms';
import {
  HAIR_TARGETS,
  MIN_LIGHTNESS_RANGE,
  RAMP_SIZE,
  buildRamp,
  chromaScaleAt,
  rampEntry,
  rampPosition,
  usableRange,
} from '../src/colour/ramp';

function targetNamed(id: string) {
  const found = HAIR_TARGETS.find((t) => t.id === id);
  if (found === undefined) throw new Error(`No preset "${id}"`);
  return found;
}

const BLONDE = targetNamed('blonde');
const JET = targetNamed('jet');

/**
 * What the shader does to one pixel.
 *
 * `rampPosition` is shared with the shader by construction — the GLSL performs
 * the same arithmetic — so this exercises the real mapping rather than a
 * paraphrase of it.
 */
function recolourPixel(
  lightness: number,
  range: { low: number; high: number },
  target: typeof BLONDE,
) {
  return rampEntry(target, rampPosition(lightness, range.low, range.high));
}

describe('ramp construction', () => {
  it('spans the target lightness range end to end', () => {
    for (const target of HAIR_TARGETS) {
      expect(rampEntry(target, 0).L).toBeCloseTo(target.lightnessLow, 6);
      expect(rampEntry(target, 1).L).toBeCloseTo(target.lightnessHigh, 6);
    }
  });

  it('rises monotonically in lightness, so strand ordering survives', () => {
    // The recolour maps each pixel's relative lightness to a ramp position. If
    // the ramp were not monotonic, two strands would swap places and the hair
    // would read as noise rather than as depth.
    for (const target of HAIR_TARGETS) {
      let previous = -Infinity;
      for (let i = 0; i < RAMP_SIZE; i++) {
        const { L } = rampEntry(target, i / (RAMP_SIZE - 1));
        expect(L).toBeGreaterThan(previous);
        previous = L;
      }
    }
  });

  it('scales chroma with lightness and eases it off at the highlight', () => {
    // D9: chroma comes from the target, scaled by per-pixel lightness. Lowlights
    // carry less of it, and the very brightest pixels are specular — the colour
    // of the light, not the hair.
    expect(chromaScaleAt(0)).toBeLessThan(chromaScaleAt(0.5));
    expect(chromaScaleAt(0.5)).toBeLessThan(chromaScaleAt(0.85));
    expect(chromaScaleAt(1)).toBeLessThan(chromaScaleAt(0.85));
  });

  it('packs RAMP_SIZE OKLab entries', () => {
    const data = buildRamp(BLONDE);
    expect(data.length).toBe(RAMP_SIZE * 4);
    expect(data[0]).toBeCloseTo(BLONDE.lightnessLow, 6);
    expect(data[(RAMP_SIZE - 1) * 4]).toBeCloseTo(BLONDE.lightnessHigh, 6);
  });
});

/**
 * The two extremes, which is where the [p5, p95] remapping either works or is
 * obviously broken. Blonde-on-black is also the single most likely real request
 * for this app: most of the styles it cares about are on people with darker
 * hair than the result they are asking to see.
 */
describe('D9 — the extremes of the lightness remap', () => {
  // Measured on thick-straight-dark: normalised p5 0.38, p95 ~0.52.
  const BLACK_HAIR = usableRange(0.38, 0.52);
  // Measured on blonde: p5 0.43, and the bright end runs to about 0.72.
  const BLONDE_HAIR = usableRange(0.43, 0.72);

  it('blonde on black actually comes out blonde', () => {
    // The failure this catches: preserving absolute per-pixel lightness, which
    // leaves black hair black with a faint warm tint. The whole point of
    // mapping through the ramp is that the output lands in the TARGET's
    // lightness range, not the input's.
    const darkest = recolourPixel(BLACK_HAIR.low, BLACK_HAIR, BLONDE);
    const brightest = recolourPixel(BLACK_HAIR.high, BLACK_HAIR, BLONDE);

    expect(darkest.L).toBeCloseTo(BLONDE.lightnessLow, 5);
    expect(brightest.L).toBeCloseTo(BLONDE.lightnessHigh, 5);

    // Every output pixel is lighter than every input pixel.
    expect(darkest.L).toBeGreaterThan(BLACK_HAIR.high);

    // And it has visible pigment, which near-black hair does not.
    expect(chroma(brightest)).toBeGreaterThan(0.05);
  });

  it('black on blonde actually comes out black', () => {
    const darkest = recolourPixel(BLONDE_HAIR.low, BLONDE_HAIR, JET);
    const brightest = recolourPixel(BLONDE_HAIR.high, BLONDE_HAIR, JET);

    expect(darkest.L).toBeCloseTo(JET.lightnessLow, 5);
    expect(brightest.L).toBeCloseTo(JET.lightnessHigh, 5);

    // Every output pixel is darker than every input pixel.
    expect(brightest.L).toBeLessThan(BLONDE_HAIR.low);

    // Jet black is nearly achromatic. Forcing chroma in would read as dye.
    expect(chroma(brightest)).toBeLessThan(0.02);
  });

  it('keeps relative strand detail through both extremes', () => {
    // Three strands, dark to light. Whatever the target, they must stay in
    // order and stay distinguishable — that separation IS the strand detail,
    // and flattening it is what makes a recolour look like paint.
    const strands = [0.40, 0.45, 0.50];

    for (const target of [BLONDE, JET]) {
      const out = strands.map((L) => recolourPixel(L, BLACK_HAIR, target).L);
      expect(out[0]).toBeLessThan(out[1]);
      expect(out[1]).toBeLessThan(out[2]);
      expect(out[2] - out[0]).toBeGreaterThan(0.05);
    }
  });

  it('clamps outside the window, which is a known defect', () => {
    // Documents current behaviour rather than endorsing it. A p5-p95 window
    // puts 10% of pixels outside by construction, and measured against the
    // smoothed window the shader really uses it reaches 60% on one fixture and
    // 86% of one side of a head — rendering as a flat blob (SPEC section 4.4).
    //
    // The fix is a soft knee, held until the window itself is stable so the
    // improvement can be attributed. When that lands, this test should be
    // replaced by one asserting that pixels outside the window still differ
    // from each other.
    const edge = recolourPixel(BLACK_HAIR.low, BLACK_HAIR, BLONDE);
    const below = recolourPixel(BLACK_HAIR.low - 0.05, BLACK_HAIR, BLONDE);
    const wayBelow = recolourPixel(BLACK_HAIR.low - 0.15, BLACK_HAIR, BLONDE);

    expect(below.L).toBeCloseTo(edge.L, 6);
    expect(wayBelow.L).toBeCloseTo(edge.L, 6);
  });

});

describe('narrow lightness windows', () => {
  it('widens a window too tight to stretch a ramp across', () => {
    // Uniform hair can measure a p5..p95 of almost nothing. Mapping a full ramp
    // onto that amplifies sensor noise into banding: every scrap of shadow
    // becomes a lowlight.
    const widened = usableRange(0.5, 0.52);
    expect(widened.high - widened.low).toBeCloseTo(MIN_LIGHTNESS_RANGE, 6);
    // Widened around the middle, so the hair does not shift lighter or darker.
    expect((widened.low + widened.high) / 2).toBeCloseTo(0.51, 6);
  });

  it('leaves a usable window alone', () => {
    const kept = usableRange(0.3, 0.6);
    expect(kept.low).toBe(0.3);
    expect(kept.high).toBe(0.6);
  });
});
