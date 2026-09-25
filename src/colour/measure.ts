import { MIN_USABLE_SAMPLES } from '../pipeline/colourSampler';
import type { SampleSet } from '../pipeline/colourSampler';
import { slotUv } from '../pipeline/colourSampler';
import type { Lms } from './lms';
import { clusterHair, lightnessWindow, normalisedSamples, rawSamples } from './cluster';
import type { HairColour } from './cluster';
import { skinReferenceFrom } from './reference';
import type { SkinReference } from './reference';

/**
 * One colour reading, from two gathered sample sets.
 *
 * Everything here runs on the CPU over a few thousand samples at the colour
 * cadence — a few times a second, not per frame. That is deliberately not a D1
 * violation: D1 prohibits per-pixel work at frame rate, and the per-pixel half
 * of this (sRGB decode, the LMS matrix) already happened in the gather shader.
 * What crosses to the CPU is samples, not a frame.
 *
 * A reading is not a claim. Nothing here derives a statement about the user's
 * hair colour, and D7 says nothing may: the error rate for unpigmented hair is
 * unmeasured at n=1, so no verdict can be stated honestly. The reading exists to
 * drive D9's render window and to be looked at in diagnostics. If a future
 * change wants to turn one into a suggestion, read
 * docs/decisions/0005-no-colour-verdict-is-claimed.md first — two earlier
 * versions of that idea each told a different group of people the wrong thing.
 */

export interface ColourReading {
  readonly skin: SkinReference;
  readonly hair: HairColour | null;
  readonly hairSamples: number;
  readonly grid: number;
  /**
   * Mean linear level of the samples BEFORE the skin division, as a cube root
   * so it reads on a lightness-like scale.
   *
   * Here to separate the causes of drift. The D6 ratio cancels a multiplicative
   * gain, so if auto-exposure moves, both of these move together and the
   * normalised reading should not. If these are steady and the normalised
   * reading still moves, the cause is elsewhere. SPEC section 4 already records
   * that illuminant and camera processing were never separated, and tone
   * mapping is not a per-channel gain.
   */
  readonly rawHairLevel: number;
  readonly rawSkinLevel: number;
  /**
   * Too few hair samples to fit anything trustworthy.
   *
   * Not an error. It is the honest outcome for hair too sparse to measure. D10
   * would route this case to Studio, which has no stability requirement, but
   * D10 is out of v1 (SPEC D10, amended 2026-09-26): Mirror and Studio are
   * separate tabs, and this flag hands off to nothing.
   */
  readonly insufficient: boolean;
  /**
   * How the shader's lightness window actually lands on this frame's hair.
   *
   * Present only when a render window is supplied. The window is smoothed and
   * therefore lags the hair, so the fraction clamped is not the 10% that p5-p95
   * implies by construction — it is whatever the lag makes it.
   *
   * RAW samples against the raw render window, the comparison the shader makes
   * (SPEC section 8 step 2). Before that it compared normalised samples against
   * the normalised window, which was internally consistent and blind to the
   * space mismatch the render actually had.
   */
  readonly window: WindowFit | null;
  /**
   * p5 and p95 of hair lightness WITHOUT the D6 division.
   *
   * `hair.lightnessLow/High` are relative to the subject's own skin, which is
   * what D6 is for and what makes them incomparable between subjects as levels:
   * the backlit black-haired fixture normalises to a p5 of 0.386 against dark
   * blonde's 0.213. This is the same percentiles off the raw frame, which is
   * the only form in which "how light is hair of this shade" has an answer.
   *
   * SINCE SPEC SECTION 8 STEP 2 THE RENDER WINDOW IS BUILT FROM THIS, smoothed,
   * because the shader compares raw pixel lightness against it. It is also the
   * space the preset width anchor is stated in. Nothing thresholds on it.
   */
  readonly rawWindow: { low: number; high: number };
}

export interface WindowFit {
  /** Fraction of hair samples below the window, pinned to the ramp's dark end. */
  readonly belowFraction: number;
  /** Fraction above it, pinned to the bright end. */
  readonly aboveFraction: number;
  /** Lightness spread of samples in the left and right halves of the hair box. */
  readonly leftSd: number;
  readonly rightSd: number;
  /** Clamped fraction within each half, which is what a flat side would show as. */
  readonly leftClamped: number;
  readonly rightClamped: number;
  /**
   * WHERE EACH SIDE SITS IN THE WINDOW, rather than how much of it is outside.
   *
   * `leftClamped` and `rightClamped` answer "how much of this half is past an
   * edge", which a lagging window and a genuinely darker side produce alike: if
   * the window is chasing the hair, both halves clamp together and the split
   * between them is whatever the geometry was at that instant. These say
   * something the fractions cannot — where the half's own distribution lies
   * against the window the shader is using.
   *
   * A steady window with one half's MEDIAN near or below the low edge is a side
   * that is genuinely dark relative to a whole-head window, which no amount of
   * smoothing produces. A steady window with both medians well inside it and
   * only the p5 tails differing is an ordinary shaded side. The two need
   * separating before anything is built to fix either.
   *
   * Raw lightness, the same space as `low` and `high` below and as the pixels
   * the shader maps, so the three are directly comparable and there is no sign
   * convention to misread.
   */
  readonly leftP5: number;
  readonly leftP50: number;
  readonly rightP5: number;
  readonly rightP50: number;
  /**
   * The window these were measured against, echoed back.
   *
   * The smoothed render window is only otherwise visible as a latest-reading
   * diagnostic, so a session distribution of the side percentiles had nothing
   * to be read against. Echoing it here keeps the comparison inside one
   * reading rather than pairing a distribution with a point estimate.
   */
  readonly low: number;
  readonly high: number;
  /**
   * What the clamp is actually destroying, as opposed to how much of it it does.
   *
   * `belowFraction` says how many pixels land on one ramp entry. It does not say
   * whether those pixels differed from each other to begin with, and that is the
   * question a soft knee turns on: a knee spreads the tail back across the ramp,
   * so it can only recover detail the tail still contains. If `belowSpread` is
   * near zero the tail was uniform before it was clamped and no remapping will
   * put texture back into it — the flatness would be in the source, or in the
   * mask, and the knee would be the wrong fix aimed confidently.
   *
   * `depth` is the mean distance past the window edge, which sizes how far a
   * knee or an extrapolation has to reach. `spread` is the standard deviation of
   * lightness among the clamped samples themselves, which says whether there is
   * anything out there to reach for. Read `spread` against the window width.
   */
  readonly belowDepth: number;
  readonly belowSpread: number;
  /**
   * The DEEPEST single sample below the window, not the mean of them.
   *
   * `belowDepth` is a mean over the clamped set, so it understates what the
   * extension has to cover -- the same argument section 4.6 makes about sizing
   * the knee against a mean. The flat block is a worst-instant, worst-pixel
   * symptom, and the sRGB floor bound (D9) has to hold for the deepest pixel
   * rather than the average one.
   */
  readonly belowMaxDepth: number;
  /**
   * Percentiles of below-window depth, which is what the D9 floor bound is
   * actually asking for.
   *
   * The two ends are both known-wrong. `belowDepth` is a mean over the clamped
   * set -- the statistic section 4.6 criticises for sizing a mechanism against
   * the typical case when the symptom is a worst case. `belowMaxDepth` is one
   * pixel, and one sample driving a decision is what closed D7.
   *
   * Read `belowCount` beside p99: on a reading with ~60 clamped samples, p99 is
   * the second-highest value and is therefore close to n=1 again. p95 has
   * several samples behind it at that count.
   */
  readonly belowDepthP95: number;
  readonly belowDepthP99: number;
  /** How many samples the percentiles above are computed from. */
  readonly belowCount: number;
  readonly aboveDepth: number;
  readonly aboveSpread: number;
}

/**
 * One percentile of a lightness sample set, by nearest rank.
 *
 * Same estimator as `lightnessWindow` uses for p5/p95, so a depth percentile and
 * the window edge it is measured from are computed the same way.
 */
function lightnessPercentile(values: readonly number[], fraction: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(
    sorted.length - 1,
    Math.max(0, Math.round(fraction * (sorted.length - 1))),
  );
  return sorted[index];
}

/** Mean of (l+m+s)/3 over valid samples, cube-rooted onto a lightness-like scale. */
function rawLevel(set: SampleSet): number {
  let total = 0;
  let n = 0;
  for (let slot = 0; slot < set.grid * set.grid; slot++) {
    const base = slot * 4;
    if (set.data[base + 3] <= 0.5) continue;
    total += (set.data[base] + set.data[base + 1] + set.data[base + 2]) / 3;
    n += 1;
  }
  return n === 0 ? 0 : Math.cbrt(total / n);
}

/**
 * Measure how the render window sits on the hair.
 *
 * Split left/right because a flat side is the symptom being chased: if one half
 * clamps far more than the other, the window is the cause; if both clamp
 * equally but one half has much lower spread to begin with, the detail was
 * never in the source.
 */
function windowFit(
  set: SampleSet,
  lightness: readonly number[],
  us: readonly number[],
  low: number,
  high: number,
): WindowFit {
  const middle = (set.region.x0 + set.region.x1) / 2;

  let below = 0;
  let above = 0;
  const left: number[] = [];
  const right: number[] = [];
  let leftClamped = 0;
  let rightClamped = 0;
  // The clamped samples themselves, kept so their own spread can be measured.
  const belowValues: number[] = [];
  const aboveValues: number[] = [];
  let belowDepthTotal = 0;
  let aboveDepthTotal = 0;

  for (let i = 0; i < lightness.length; i++) {
    const L = lightness[i];
    const isBelow = L < low;
    const isAbove = L > high;
    if (isBelow) {
      below += 1;
      belowValues.push(L);
      belowDepthTotal += low - L;
    }
    if (isAbove) {
      above += 1;
      aboveValues.push(L);
      aboveDepthTotal += L - high;
    }

    if (us[i] < middle) {
      left.push(L);
      if (isBelow || isAbove) leftClamped += 1;
    } else {
      right.push(L);
      if (isBelow || isAbove) rightClamped += 1;
    }
  }

  const sd = (values: number[]): number => {
    if (values.length < 2) return 0;
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    return Math.sqrt(values.reduce((a, b) => a + (b - mean) * (b - mean), 0) / values.length);
  };

  const n = Math.max(1, lightness.length);
  return {
    belowFraction: below / n,
    aboveFraction: above / n,
    leftSd: sd(left),
    rightSd: sd(right),
    leftClamped: left.length === 0 ? 0 : leftClamped / left.length,
    rightClamped: right.length === 0 ? 0 : rightClamped / right.length,
    // Nearest rank on each half's own samples, the same estimator the window
    // edges themselves use.
    leftP5: left.length === 0 ? 0 : lightnessPercentile(left, 0.05),
    leftP50: left.length === 0 ? 0 : lightnessPercentile(left, 0.5),
    rightP5: right.length === 0 ? 0 : lightnessPercentile(right, 0.05),
    rightP50: right.length === 0 ? 0 : lightnessPercentile(right, 0.5),
    low,
    high,
    belowDepth: below === 0 ? 0 : belowDepthTotal / below,
    // The single deepest sample, which is what the flat block is made of.
    belowMaxDepth: belowValues.length === 0 ? 0 : low - Math.min(...belowValues),
    // Depth ascends as lightness descends, so the deep percentiles of depth are
    // the low percentiles of lightness.
    belowDepthP95: belowValues.length === 0 ? 0 : low - lightnessPercentile(belowValues, 0.05),
    belowDepthP99: belowValues.length === 0 ? 0 : low - lightnessPercentile(belowValues, 0.01),
    belowCount: belowValues.length,
    belowSpread: sd(belowValues),
    aboveDepth: above === 0 ? 0 : aboveDepthTotal / above,
    aboveSpread: sd(aboveValues),
  };
}

export function readColour(
  hairSet: SampleSet,
  skinSet: SampleSet,
  renderWindow?: { low: number; high: number },
  /**
   * Reference to normalise against, in place of this frame's own.
   *
   * D6 divides hair by skin to cancel a shared illuminant. That only reduces
   * variance when the two are correlated. Across rooms they are — which is what
   * SPEC section 4 measured. Within one clip the illuminant is fixed and the
   * variation is pose and shading, which is independent between hair and face,
   * so the division adds the reference's variance instead of cancelling
   * anything. Passing a temporally smoothed reference keeps the illuminant
   * cancellation and stops the per-reading noise coming with it.
   */
  reference?: Lms,
): ColourReading | null {
  // The face geometry comes from the sample set, not from the live landmarks:
  // these samples were gathered against that geometry, several frames ago.
  const skin = skinReferenceFrom(skinSet, skinSet.faceMap);
  if (skin.lms === null) return null;

  const insufficient = hairSet.valid < MIN_USABLE_SAMPLES;
  if (insufficient) {
    return {
      skin,
      hair: null,
      hairSamples: hairSet.valid,
      grid: hairSet.grid,
      rawHairLevel: rawLevel(hairSet),
      rawSkinLevel: rawLevel(skinSet),
      window: null,
      // Too few samples to cluster is also too few to take percentiles from.
      rawWindow: { low: 0, high: 0 },
      insufficient: true,
    };
  }

  const normalised = normalisedSamples(hairSet, reference ?? skin.lms);
  const hair = clusterHair(normalised);

  // The same window without the D6 division: what the render window is built
  // from (smoothed, by the caller), because the shader compares raw pixels.
  const raw = rawSamples(hairSet);
  const rawWindow = lightnessWindow(raw);

  // Sample positions, recovered in the same slot order rawSamples produced.
  let fit: WindowFit | null = null;
  if (renderWindow !== undefined) {
    const lightness: number[] = [];
    const us: number[] = [];
    for (let slot = 0; slot < hairSet.grid * hairSet.grid; slot++) {
      if (hairSet.data[slot * 4 + 3] <= 0.5) continue;
      us.push(slotUv(hairSet, slot).u);
    }
    for (const sample of raw) lightness.push(sample.L);
    fit = windowFit(hairSet, lightness, us, renderWindow.low, renderWindow.high);
  }

  return {
    skin,
    hair,
    rawWindow,
    hairSamples: hairSet.valid,
    grid: hairSet.grid,
    rawHairLevel: rawLevel(hairSet),
    rawSkinLevel: rawLevel(skinSet),
    window: fit,
    insufficient: false,
  };
}
