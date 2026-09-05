import { MIN_USABLE_SAMPLES } from '../pipeline/colourSampler';
import type { SampleSet } from '../pipeline/colourSampler';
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

export function readColour(hairSet: SampleSet, skinSet: SampleSet): ColourReading | null {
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
      insufficient: true,
    };
  }

  const hair = clusterHair(normalisedSamples(hairSet, skin.lms));

  return {
    skin,
    hair,
    neutrality: hair === null ? null : neutralityOf(hair.chroma, hair.representative.L),
    hairSamples: hairSet.valid,
    grid: hairSet.grid,
    rawHairLevel: rawLevel(hairSet),
    rawSkinLevel: rawLevel(skinSet),
    insufficient: false,
  };
}
