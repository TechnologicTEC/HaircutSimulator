import type { SampleSet } from '../pipeline/colourSampler';
import { slotUv } from '../pipeline/colourSampler';
import { FEATURE_NAMES, featureAt } from '../vision/faceContours';
import type { FaceMap, FeatureName } from '../vision/faceContours';
import { lmsToOkLab } from './lms';
import type { Lms, OkLab } from './lms';

/**
 * The skin reference (D6), and an audit of what went into it.
 *
 * The segmenter's face-skin class is a region, not a guarantee. Whether it also
 * covers lips, eyes and brows is a property of the model that nobody has
 * checked, so this measures it rather than assuming either way: every sample is
 * tagged with the facial feature it landed in, and the reference is reported
 * both with and without them.
 *
 * The estimator is a per-channel median, not a mean. A mean lets a small number
 * of saturated pixels — lips, a shadow, a catchlight — move the reference, and
 * the reference is the denominator for every hair colour measured against it.
 */

export interface FeatureAudit {
  readonly feature: FeatureName;
  /** Face-skin-classified samples that landed inside this feature's box. */
  readonly count: number;
  readonly medianOkLab: OkLab | null;
  /** OKLab distance from the feature-excluded reference. How wrong including it would be. */
  readonly distance: number;
}

export interface SkinReference {
  /** Median LMS over face-skin samples outside every facial feature. */
  readonly lms: Lms | null;
  readonly okLab: OkLab | null;
  /** Samples used for the reference above. */
  readonly count: number;
  /** Samples classified as face-skin but falling inside a feature box. */
  readonly featureCount: number;
  /**
   * Slots landing inside a feature box, whether or not the segmenter called
   * them skin.
   *
   * This is the control for the count above. A featureCount of zero means one
   * of two very different things — the class genuinely excludes lips and eyes,
   * or the geometry is wrong and the test never fires — and only the ratio
   * between these two numbers tells them apart.
   */
  readonly slotsInFeature: number;
  readonly audit: readonly FeatureAudit[];
  /**
   * How far the reference moves if features are left in.
   *
   * This is the number that decides whether excluding them is necessary. If it
   * is small the exclusion is harmless caution; if it is not, every hair colour
   * measured against an unexcluded reference is biased by it.
   */
  readonly exclusionShift: number;
}

function medianOf(values: number[]): number {
  if (values.length === 0) return 0;
  values.sort((a, b) => a - b);
  const middle = values.length >> 1;
  return values.length % 2 === 1 ? values[middle] : (values[middle - 1] + values[middle]) / 2;
}

function medianLms(samples: Lms[]): Lms | null {
  if (samples.length === 0) return null;
  return {
    l: medianOf(samples.map((s) => s.l)),
    m: medianOf(samples.map((s) => s.m)),
    s: medianOf(samples.map((s) => s.s)),
  };
}

function distance(a: OkLab, b: OkLab): number {
  return Math.hypot(a.L - b.L, a.a - b.a, a.b - b.b);
}

/**
 * Build the skin reference from a gathered sample set.
 *
 * `map` supplies the facial feature boxes. Samples arrive in frame-texture UV,
 * where v increases upward; the landmark space has y increasing downward, so
 * the flip happens here at the one place the two meet.
 */
export function skinReferenceFrom(set: SampleSet, map: FaceMap | null): SkinReference {
  const clean: Lms[] = [];
  const byFeature = new Map<FeatureName, Lms[]>();
  let slotsInFeature = 0;

  for (let slot = 0; slot < set.grid * set.grid; slot++) {
    const base = slot * 4;

    if (map === null) {
      if (set.data[base + 3] > 0.5) {
        clean.push({ l: set.data[base], m: set.data[base + 1], s: set.data[base + 2] });
      }
      continue;
    }

    // Position is tested before validity, so the control count covers every
    // slot the grid put inside a feature rather than only the ones the
    // segmenter already agreed were skin.
    const { u, v } = slotUv(set, slot);
    const feature = featureAt(map, u, 1 - v);
    if (feature !== null) slotsInFeature += 1;

    if (set.data[base + 3] <= 0.5) continue;
    const sample: Lms = { l: set.data[base], m: set.data[base + 1], s: set.data[base + 2] };

    if (feature === null) {
      clean.push(sample);
    } else {
      const bucket = byFeature.get(feature);
      if (bucket === undefined) byFeature.set(feature, [sample]);
      else bucket.push(sample);
    }
  }

  const cleanLms = medianLms(clean);
  const cleanLab = cleanLms === null ? null : lmsToOkLab(cleanLms);

  const audit: FeatureAudit[] = [];
  let featureCount = 0;
  const everything = [...clean];

  for (const feature of FEATURE_NAMES) {
    const bucket = byFeature.get(feature) ?? [];
    featureCount += bucket.length;
    everything.push(...bucket);

    const lms = medianLms(bucket);
    const okLab = lms === null ? null : lmsToOkLab(lms);
    audit.push({
      feature,
      count: bucket.length,
      medianOkLab: okLab,
      distance: okLab !== null && cleanLab !== null ? distance(okLab, cleanLab) : 0,
    });
  }

  const unfilteredLms = medianLms(everything);
  const unfilteredLab = unfilteredLms === null ? null : lmsToOkLab(unfilteredLms);

  return {
    lms: cleanLms,
    okLab: cleanLab,
    count: clean.length,
    featureCount,
    slotsInFeature,
    audit,
    exclusionShift:
      cleanLab !== null && unfilteredLab !== null ? distance(cleanLab, unfilteredLab) : 0,
  };
}
