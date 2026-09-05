import { MIN_USABLE_SAMPLES } from '../pipeline/colourSampler';
import type { SampleSet } from '../pipeline/colourSampler';
import { slotUv } from '../pipeline/colourSampler';
import type { Lms } from './lms';
import { clusterHair, normalisedSamples } from './cluster';
import type { HairColour } from './cluster';
import { neutralityOf } from './neutrality';
import type { NeutralityVerdict } from './neutrality';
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
 */

export interface ColourReading {
  readonly skin: SkinReference;
  readonly hair: HairColour | null;
  /**
   * UNSUPPORTABLE AS IT STANDS. See docs/decisions/0003.
   *
   * Kept emitting so the diagnostics stay readable, but the distributions in
   * SPEC section 4.4 show the axes it rests on do not separate the subjects.
   * Deciding what D7 can honestly claim is deferred until D6's denominator is
   * fixed, because the numbers this was calibrated against are contaminated by
   * a wandering skin reference.
   */
  readonly neutrality: NeutralityVerdict | null;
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
   * Not an error. It is the honest outcome for hair too sparse to measure, and
   * it is also the D10 handoff signal — Studio has no stability requirement, so
   * that is where this case belongs rather than in a confident live answer.
   */
  readonly insufficient: boolean;
  /**
   * How the shader's lightness window actually lands on this frame's hair.
   *
   * Present only when a render window is supplied. The window is smoothed and
   * therefore lags the hair, so the fraction clamped is not the 10% that p5-p95
   * implies by construction — it is whatever the lag makes it.
   */
  readonly window: WindowFit | null;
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

  for (let i = 0; i < lightness.length; i++) {
    const L = lightness[i];
    const isBelow = L < low;
    const isAbove = L > high;
    if (isBelow) below += 1;
    if (isAbove) above += 1;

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
      neutrality: null,
      hairSamples: hairSet.valid,
      grid: hairSet.grid,
      rawHairLevel: rawLevel(hairSet),
      rawSkinLevel: rawLevel(skinSet),
      window: null,
      insufficient: true,
    };
  }

  const normalised = normalisedSamples(hairSet, reference ?? skin.lms);
  const hair = clusterHair(normalised);

  // Sample positions, recovered in the same order normalisedSamples produced.
  let fit: WindowFit | null = null;
  if (renderWindow !== undefined) {
    const lightness: number[] = [];
    const us: number[] = [];
    for (let slot = 0; slot < hairSet.grid * hairSet.grid; slot++) {
      if (hairSet.data[slot * 4 + 3] <= 0.5) continue;
      us.push(slotUv(hairSet, slot).u);
    }
    for (const sample of normalised) lightness.push(sample.L);
    fit = windowFit(hairSet, lightness, us, renderWindow.low, renderWindow.high);
  }

  return {
    skin,
    hair,
    neutrality: hair === null ? null : neutralityOf(hair.chroma, hair.representative.L),
    hairSamples: hairSet.valid,
    grid: hairSet.grid,
    rawHairLevel: rawLevel(hairSet),
    rawSkinLevel: rawLevel(skinSet),
    window: fit,
    insufficient: false,
  };
}
