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
  readonly neutrality: NeutralityVerdict | null;
  readonly hairSamples: number;
  readonly grid: number;
  /**
   * Too few hair samples to fit anything trustworthy.
   *
   * Not an error. It is the honest outcome for hair too sparse to measure, and
   * it is also the D10 handoff signal — Studio has no stability requirement, so
   * that is where this case belongs rather than in a confident live answer.
   */
  readonly insufficient: boolean;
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
      insufficient: true,
    };
  }

  const hair = clusterHair(normalisedSamples(hairSet, skin.lms));

  return {
    skin,
    hair,
    // Both axes: D7 needs lightness as well as chroma, because black hair is
    // achromatic too. See neutrality.ts.
    neutrality: hair === null ? null : neutralityOf(hair.chroma, hair.representative.L),
    hairSamples: hairSet.valid,
    grid: hairSet.grid,
    insufficient: false,
  };
}
