import type { SampleSet } from '../pipeline/colourSampler';
import { chroma, lmsToOkLab, normaliseAgainstSkin } from './lms';
import type { Lms, OkLab } from './lms';

/**
 * k-means over normalised hair samples, seeded by lightness.
 *
 * Seeding matters twice over. It makes clusters come out ordered lowlight to
 * highlight, which is what D9 maps onto a colour ramp; and it makes the fit
 * deterministic, without which no fixture test could assert anything about the
 * result. Random seeding would give a different answer on every run of the same
 * clip.
 */

export interface Cluster {
  readonly okLab: OkLab;
  /** Share of samples in this cluster, 0..1. */
  readonly weight: number;
}

export interface HairColour {
  readonly clusters: readonly Cluster[];
  /** Median across all samples. Robust, and what diagnostics report. */
  readonly representative: OkLab;
  readonly chroma: number;
  readonly sampleCount: number;
  /**
   * Spread ACROSS the samples in this one gather.
   *
   * Not the same thing as how much the reading moves between gathers, and the
   * comparison between the two is what says whether a moving reading means the
   * hair changed or merely that different pixels were sampled. See
   * docs/SPEC.md section 4.4.
   */
  readonly chromaSd: number;
  readonly lightnessSd: number;
  /** Lightness range, trimmed. D9 maps this onto the ramp so strand detail survives. */
  readonly lightnessLow: number;
  readonly lightnessHigh: number;
}

const DEFAULT_K = 4;
const MAX_ITERATIONS = 20;
const CONVERGENCE = 1e-4;

/** Normalise every valid sample against the skin reference (D6). */
/**
 * The same samples WITHOUT the D6 division: OKLab straight off the frame.
 *
 * D6-normalised lightness is relative to the subject's own skin, which is what
 * makes it comparable across rooms and what makes it useless as an absolute
 * level. Measured: the backlit black-haired fixture reports a p5 of 0.386 while
 * dark blonde reports 0.213 — an impossible ordering, and 10 sd apart, because
 * bright hair against a shadowed face normalises high.
 *
 * So anything that needs to know how light hair actually *is* — as opposed to
 * how light it is relative to its owner's face — has to read it here. This is
 * illuminant-contaminated by construction, exactly as D6 says, and that is
 * acceptable for the one question it answers: what lightness does real hair of
 * this shade occupy in an ordinary photograph, which is the same contamination
 * every reference photograph carries.
 *
 * Never feed these to the clustering or to any threshold. D6 exists because
 * absolute colour comparisons across subjects do not work.
 */
export function rawSamples(set: SampleSet): OkLab[] {
  const out: OkLab[] = [];
  for (let slot = 0; slot < set.grid * set.grid; slot++) {
    const base = slot * 4;
    if (set.data[base + 3] <= 0.5) continue;
    out.push(
      lmsToOkLab({ l: set.data[base], m: set.data[base + 1], s: set.data[base + 2] }),
    );
  }
  return out;
}

/** p5 and p95 of a sample set's lightness, the window D9's ramp spans. */
export function lightnessWindow(samples: readonly OkLab[]): { low: number; high: number } {
  const sorted = samples.map((s) => s.L).sort((a, b) => a - b);
  return { low: percentile(sorted, 0.05), high: percentile(sorted, 0.95) };
}

export function normalisedSamples(set: SampleSet, skin: Lms): OkLab[] {
  const out: OkLab[] = [];
  for (let slot = 0; slot < set.grid * set.grid; slot++) {
    const base = slot * 4;
    if (set.data[base + 3] <= 0.5) continue;
    out.push(
      normaliseAgainstSkin({ l: set.data[base], m: set.data[base + 1], s: set.data[base + 2] }, skin),
    );
  }
  return out;
}

function percentile(sorted: readonly number[], fraction: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.round(fraction * (sorted.length - 1))));
  return sorted[index];
}

export function clusterHair(samples: readonly OkLab[], k = DEFAULT_K): HairColour | null {
  if (samples.length === 0) return null;

  const byLightness = [...samples].sort((a, b) => a.L - b.L);
  const lightness = byLightness.map((s) => s.L);

  // Seed at evenly spaced lightness percentiles: cluster 0 starts on the
  // darkest strands, cluster k-1 on the brightest, and they stay in that order.
  let centroids: OkLab[] = [];
  for (let i = 0; i < k; i++) {
    const at = byLightness[
      Math.min(byLightness.length - 1, Math.floor(((i + 0.5) / k) * byLightness.length))
    ];
    centroids.push(at);
  }

  const assignment = new Int32Array(samples.length);

  for (let iteration = 0; iteration < MAX_ITERATIONS; iteration++) {
    for (let i = 0; i < samples.length; i++) {
      const point = samples[i];
      let best = 0;
      let bestDistance = Infinity;
      for (let c = 0; c < centroids.length; c++) {
        const centroid = centroids[c];
        const dL = point.L - centroid.L;
        const da = point.a - centroid.a;
        const db = point.b - centroid.b;
        const d = dL * dL + da * da + db * db;
        if (d < bestDistance) {
          bestDistance = d;
          best = c;
        }
      }
      assignment[i] = best;
    }

    const sums = Array.from({ length: k }, () => ({ L: 0, a: 0, b: 0, n: 0 }));
    for (let i = 0; i < samples.length; i++) {
      const bucket = sums[assignment[i]];
      bucket.L += samples[i].L;
      bucket.a += samples[i].a;
      bucket.b += samples[i].b;
      bucket.n += 1;
    }

    let shift = 0;
    const next: OkLab[] = [];
    for (let c = 0; c < k; c++) {
      const bucket = sums[c];
      if (bucket.n === 0) {
        // An empty cluster keeps its seed rather than being re-seeded randomly,
        // which would break determinism for no gain.
        next.push(centroids[c]);
        continue;
      }
      const moved = { L: bucket.L / bucket.n, a: bucket.a / bucket.n, b: bucket.b / bucket.n };
      shift = Math.max(
        shift,
        Math.hypot(moved.L - centroids[c].L, moved.a - centroids[c].a, moved.b - centroids[c].b),
      );
      next.push(moved);
    }

    centroids = next;
    if (shift < CONVERGENCE) break;
  }

  const counts = new Array<number>(k).fill(0);
  for (let i = 0; i < samples.length; i++) counts[assignment[i]] += 1;

  const clusters: Cluster[] = centroids
    .map((okLab, index) => ({ okLab, weight: counts[index] / samples.length }))
    .filter((cluster) => cluster.weight > 0)
    .sort((a, b) => a.okLab.L - b.okLab.L);

  // Median rather than centroid-of-centroids: one bright specular cluster
  // should not drag the headline colour, and it is the headline colour that
  // D7 decides on and D11 shows the user.
  const sortedA = samples.map((s) => s.a).sort((x, y) => x - y);
  const sortedB = samples.map((s) => s.b).sort((x, y) => x - y);
  const representative: OkLab = {
    L: percentile(lightness, 0.5),
    a: percentile(sortedA, 0.5),
    b: percentile(sortedB, 0.5),
  };

  let chromaSum = 0;
  let chromaSq = 0;
  let lightSum = 0;
  let lightSq = 0;
  for (const sample of samples) {
    const c = chroma(sample);
    chromaSum += c;
    chromaSq += c * c;
    lightSum += sample.L;
    lightSq += sample.L * sample.L;
  }
  const n = samples.length;
  const spread = (sum: number, sumSq: number): number =>
    n < 2 ? 0 : Math.sqrt(Math.max(0, sumSq / n - (sum / n) * (sum / n)));

  return {
    clusters,
    representative,
    chroma: chroma(representative),
    chromaSd: spread(chromaSum, chromaSq),
    lightnessSd: spread(lightSum, lightSq),
    sampleCount: samples.length,
    // Trimmed rather than min/max: the extremes of a hair sample are specular
    // highlights and shadowed roots, and stretching a ramp across those wastes
    // most of it on pixels that barely exist.
    lightnessLow: percentile(lightness, 0.05),
    lightnessHigh: percentile(lightness, 0.95),
  };
}
