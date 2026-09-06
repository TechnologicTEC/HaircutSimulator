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
 * MULTI-TONE: hue varies along the ramp, not just lightness and chroma.
 *
 * The first version gave each preset one hue and one peak chroma, and scaled
 * that chroma by a fixed curve. That curve encoded two things hair really does
 * — chroma rises with lightness, then falls at the very top where highlights
 * are specular and take the colour of the light rather than the hair. Both are
 * kept. What it could not express is the third, which is most of why a
 * single-hue ramp reads as dyed:
 *
 *   **Real hair changes hue from root to tip.** Lowlights sit cooler and
 *   duller, midtones carry the colour the shade is named for, and highlights
 *   run warmer as well as lighter. A ramp holding one hue across its whole
 *   range is a colour swatch stretched over a head.
 *
 * So a target is now a short list of stops, each with its own lightness, hue
 * and chroma, interpolated between. The two effects the old curve encoded are
 * expressed directly in the stop values instead of being applied on top, which
 * is strictly more expressive and keeps them visible where they are set.
 *
 * Interpolation is polar — lightness, chroma and hue each interpolated
 * separately — rather than Cartesian in a/b. Interpolating a and b directly
 * between two hues passes near the neutral axis and desaturates through the
 * middle of the transition. The arcs here are small, so the difference is
 * subtle, but it is subtle in the direction of looking washed out.
 *
 * The ramp is built on the CPU and uploaded as a 64-entry lookup texture. It
 * changes when the user picks a different colour and at no other time — see
 * the note on the boundary in recolour.frag.
 */

import { okLabToLinearRgb } from './lms';
import type { OkLab } from './lms';

/** One point along a target's ramp. */
export interface RampStop {
  /** Position, 0 at the deepest lowlight and 1 at the brightest highlight. */
  readonly t: number;
  readonly L: number;
  /** OKLab hue angle in degrees. Meaningless where chroma is ~0, e.g. silver. */
  readonly hueDeg: number;
  readonly chroma: number;
}

export interface HairTarget {
  readonly id: string;
  readonly name: string;
  /**
   * Ordered by `t`, starting at 0 and ending at 1.
   *
   * Lightness must increase strictly from stop to stop. That is not a style
   * rule — the recolour maps each pixel's relative lightness to a ramp
   * position, so a non-monotonic ramp swaps two strands over and the hair reads
   * as noise instead of depth. `tests/ramp.test.ts` asserts it on every preset.
   */
  readonly stops: readonly RampStop[];
}

/**
 * Starting presets. These are eyeball values and expected to be tuned by
 * looking at them, which is the only way this particular thing can be judged —
 * the instruments can confirm the chroma was set, not that the result reads as
 * hair.
 *
 * Three revisions so far, all from live viewing:
 *
 *   1. Silver and platinum read as neon and came down substantially in
 *      lightness. Nobody's hair, dyed included, reaches the lightness the first
 *      values used. Jet was too black and came up.
 *   2. **Silver was blue.** It sat at hue 250°, which in OKLab is −a/−b, and it
 *      read as slate. The reasoning behind the first revision was that "cool"
 *      is the opposite of "neon warm", and for a light achromatic shade that is
 *      simply wrong: silver hair is achromatic or very slightly warm, and blue
 *      is the one hue that reads unmistakably as fake.
 *   3. **Two corrections that the blue had been hiding**, below.
 *
 * SILVER WAS ALSO TOO DARK, and nobody could see it while it was blue.
 *
 * Removing the blue did not change silver's lightness — the envelope stayed at
 * 0.46–0.68 and the rendered greys matched to within a hex digit. What changed
 * is that a blue-grey against warm skin reads as metallic, and the same
 * lightness in warm grey reads as mousy brown. So the fix exposed a second
 * fault rather than causing one: at 0.46–0.68 silver is a mid-DARK grey, close
 * enough to jet's highlight (L 0.41) that a frame where the window drifts one
 * way for each can read as inverted. Raised to 0.52–0.74, which is a change to
 * an approved value made on purpose: it was approved while blue, and the blue
 * was concealing it.
 *
 * THE WARM PRESETS CARRIED ROUGHLY TWICE THE CHROMA OF REAL HAIR.
 *
 * Blonde read as yellow and dark blonde as mustard, which is what too much
 * chroma for the lightness looks like. Platinum was the only shade judged to
 * read as hair, so it is the reference here rather than a candidate for tuning:
 * peak chroma 0.024 at L 0.75, a ratio of about 0.032. Blonde was at 0.14 and
 * dark blonde at 0.15 — four times that.
 *
 * The anchor is measured rather than chosen. Hair chroma across the fixture set
 * runs 0.016 to 0.064, with the grey subject at 0.017 and the blonde subject at
 * 0.064 (SPEC section 4.4). Peak chroma per preset is now set near the measured
 * value for hair of that shade: blonde 0.066 against a measured 0.064, dark
 * blonde 0.050 against 0.043, silver 0.011 against grey's 0.017. Previously
 * blonde peaked at 0.104 and dark blonde at 0.090.
 *
 * ROOT-TO-TIP TRAVEL IS ANCHORED TOO, AND THE OLD COEFFICIENT WAS REASONED.
 *
 * The chroma curve this replaced was `0.3 + 0.7t`, putting the lowlight at 30%
 * of peak, from the principle that a strand in shadow shows less of its colour.
 * Directionally right, and about half of what hair does. Measured from the
 * k-means end clusters, which are ordered lowlight to highlight by
 * construction (the table under D9 in docs/SPEC.md):
 *
 *   blonde        84 readings   +11.2deg +/- 2.4   ratio 0.883
 *   long-brown    85 readings   +13.9deg +/- 3.0   ratio 0.689
 *   dark-blonde   64 readings   +22.4deg +/- 7.5   ratio 0.529
 *   curly-blonde  18 readings   +20.9deg +/- 5.2   ratio 0.486
 *
 * So hue travel is 11-22deg where presets did 20-24, and lowlight-to-peak
 * chroma is 0.49-0.88 where every preset sat at 0.42 -- below the whole
 * measured range, making preset lowlights MORE desaturated than real hair's
 * darkest tone. That is why a side pinned to t=0 read as skin rather than as
 * dark hair. Presets now travel 14deg and hold a ratio of 0.62.
 *
 * The achromatic fixtures are excluded and must stay excluded: hue is
 * atan2(b, a), and thick-straight-dark reported -16.9deg, hair cooling towards
 * the tip, which is not a thing. The ratio is also measured between cluster
 * centroids near p12 and p88 while the ramp spans p5-p95, so the true endpoint
 * ratio is more extreme and 0.62 is conservative.
 *
 * Lightness envelopes stayed fixed through this revision as well, so the travel
 * change can be judged on its own.
 *
 * HUE CEILING TIGHTENS AS CHROMA RISES.
 *
 * The 20–100° bound that fixed silver's blue is too loose for a saturated
 * shade: at chroma 0.10, hue 90° is unmistakably yellow, while at chroma 0.013
 * the hue barely shows at all. That is why platinum can sit at 88° and look
 * right where blonde could not. So anything peaking above chroma 0.03 stays
 * within 25–80° — real blonde is a desaturated gold-brown, not a yellow — and
 * the near-achromatic shades keep the wider band. `tests/ramp.test.ts` asserts
 * both.
 *
 * **Lightness envelopes are otherwise unchanged from the approved values, with
 * interior stops linear between them, so hue and chroma can be judged without
 * lightness having moved underneath them.** A first draft widened all eight
 * envelopes by 0.02–0.06 for no reason and the tests caught it, because jet's
 * highlight rose far enough to stop being darker than blonde's lowlight.
 */
export const HAIR_TARGETS: readonly HairTarget[] = [
  {
    id: 'jet',
    name: 'Jet black',
    stops: [
      { t: 0.0, L: 0.23, hueDeg: 53, chroma: 0.011 },
      { t: 0.45, L: 0.311, hueDeg: 57, chroma: 0.015 },
      { t: 0.8, L: 0.374, hueDeg: 62, chroma: 0.018 },
      { t: 1.0, L: 0.41, hueDeg: 67, chroma: 0.011 },
    ],
  },
  {
    id: 'darkbrown',
    name: 'Dark brown',
    stops: [
      { t: 0.0, L: 0.26, hueDeg: 46, chroma: 0.028 },
      { t: 0.45, L: 0.355, hueDeg: 52, chroma: 0.038 },
      { t: 0.8, L: 0.428, hueDeg: 56, chroma: 0.045 },
      { t: 1.0, L: 0.47, hueDeg: 60, chroma: 0.031 },
    ],
  },
  {
    id: 'chestnut',
    name: 'Chestnut',
    stops: [
      { t: 0.0, L: 0.34, hueDeg: 40, chroma: 0.038 },
      { t: 0.45, L: 0.444, hueDeg: 45, chroma: 0.052 },
      { t: 0.8, L: 0.524, hueDeg: 49, chroma: 0.062 },
      { t: 1.0, L: 0.57, hueDeg: 54, chroma: 0.042 },
    ],
  },
  {
    id: 'auburn',
    name: 'Auburn',
    stops: [
      { t: 0.0, L: 0.34, hueDeg: 28, chroma: 0.053 },
      { t: 0.45, L: 0.457, hueDeg: 32, chroma: 0.071 },
      { t: 0.8, L: 0.548, hueDeg: 37, chroma: 0.085 },
      { t: 1.0, L: 0.6, hueDeg: 42, chroma: 0.058 },
    ],
  },
  {
    id: 'darkblonde',
    name: 'Dark blonde',
    stops: [
      { t: 0.0, L: 0.46, hueDeg: 56, chroma: 0.031 },
      { t: 0.45, L: 0.573, hueDeg: 62, chroma: 0.042 },
      { t: 0.8, L: 0.66, hueDeg: 66, chroma: 0.05 },
      { t: 1.0, L: 0.71, hueDeg: 70, chroma: 0.034 },
    ],
  },
  {
    id: 'blonde',
    name: 'Blonde',
    stops: [
      { t: 0.0, L: 0.6, hueDeg: 60, chroma: 0.041 },
      { t: 0.45, L: 0.717, hueDeg: 66, chroma: 0.055 },
      { t: 0.8, L: 0.808, hueDeg: 70, chroma: 0.066 },
      { t: 1.0, L: 0.86, hueDeg: 74, chroma: 0.045 },
    ],
  },
  // Platinum anchors the chroma-to-lightness ratio the warm presets were
  // rescaled against: peak 0.024 at L 0.75, about 0.032. It is the one preset
  // judged by eye to read as hair.
  //
  // Its travel changed with the rest, from 24deg to 14 and from a 0.42 lowlight
  // ratio to 0.62, because the anchor is measured hair rather than this preset.
  // At peak chroma 0.024 hue is barely visible -- which is why it read correctly
  // at 88deg where blonde did not -- so the change should be small here. Worth a
  // second look regardless: it is the reference.
  {
    id: 'platinum',
    name: 'Platinum',
    stops: [
      { t: 0.0, L: 0.6, hueDeg: 72, chroma: 0.015 },
      { t: 0.45, L: 0.686, hueDeg: 77, chroma: 0.02 },
      { t: 0.8, L: 0.752, hueDeg: 82, chroma: 0.024 },
      { t: 1.0, L: 0.79, hueDeg: 86, chroma: 0.013 },
    ],
  },
  {
    id: 'silver',
    name: 'Silver',
    stops: [
      { t: 0.0, L: 0.52, hueDeg: 59, chroma: 0.007 },
      { t: 0.45, L: 0.619, hueDeg: 63, chroma: 0.009 },
      { t: 0.8, L: 0.696, hueDeg: 68, chroma: 0.011 },
      { t: 1.0, L: 0.74, hueDeg: 73, chroma: 0.007 },
    ],
  },
];

export const RAMP_SIZE = 64;

/** Lightness at the ramp's lowlight end. */
export function rampLow(target: HairTarget): number {
  return target.stops[0].L;
}

/** Lightness at the ramp's highlight end. */
export function rampHigh(target: HairTarget): number {
  return target.stops[target.stops.length - 1].L;
}

/**
 * Interpolate a hue angle the short way round.
 *
 * Plain linear interpolation between, say, 350° and 10° travels backwards
 * through the whole colour wheel and passes through cyan on the way. No preset
 * here spans a wrap, but a warm shade whose lowlight crosses 0° is an obvious
 * thing to add later, and the failure would show up as a stripe of the wrong
 * colour partway along the ramp rather than as anything that looks like a bug.
 */
function lerpHue(from: number, to: number, k: number): number {
  const delta = (((to - from) % 360) + 540) % 360 - 180;
  return from + delta * k;
}

/** One ramp entry as OKLab. Exposed for tests and for showing swatches. */
export function rampEntry(target: HairTarget, t: number): OkLab {
  const { stops } = target;
  const clamped = Math.min(1, Math.max(0, t));

  let upper = 1;
  while (upper < stops.length - 1 && stops[upper].t < clamped) upper += 1;
  const a = stops[upper - 1];
  const b = stops[upper];

  const span = b.t - a.t;
  const k = span <= 0 ? 0 : Math.min(1, Math.max(0, (clamped - a.t) / span));

  const L = a.L + (b.L - a.L) * k;
  const chroma = a.chroma + (b.chroma - a.chroma) * k;
  const radians = (lerpHue(a.hueDeg, b.hueDeg, k) * Math.PI) / 180;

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
 * The clamp is retained on purpose, and the case against it is weaker than it
 * first looked. Measured as a distribution rather than as a single reading
 * (SPEC section 4.6), it pins 0.12-0.15 of samples on five of six fixtures —
 * close to the 0.10 that [p5, p95] implies by construction, leaving little for
 * a soft knee to recover. The 60% and 86% figures the knee was designed against
 * were near the maximum of their ranges, not typical: `curly-blonde` clamps low
 * at 0.186 +/- 0.217 and its left side at 0.300 +/- 0.323.
 *
 * That sd is the real finding. A coefficient of variation above 1 is not a
 * steadily misaligned window that a differently-shaped mapping corrects; it is
 * a window that intermittently loses the hair. A knee changes the shape of the
 * mapping, and the measured problem is its tracking.
 *
 * A knee is still worth having as a bound on the worst instant — 89% of one
 * side on a single ramp entry is a visible flat blob whether or not it is
 * typical — but it caps a tail rather than fixing the tracking, and should be
 * described that way.
 *
 * Multi-tone raised what clamping costs. The ramp now varies hue along its
 * length, so a side pinned to t=0 renders at the lowlight hue while the other
 * spans to the highlight, and the asymmetry reads as a hue split across one
 * head rather than as a flat patch. Same clamped fraction, more visible
 * failure. See SPEC section 4.6.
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
