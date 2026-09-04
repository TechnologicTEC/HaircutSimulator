import { Stat } from '../shared/stat';

/**
 * Where a frame's time goes.
 *
 *   iteration  everything below, plus whatever segmentForVideo does after our
 *              callback returns. Sum the rest and subtract to find time nobody
 *              is claiming.
 *   inference  segmentForVideo entry to callback entry. Video upload + model.
 *   texture    getAsWebGLTexture(). Should be near zero under the GPU
 *              delegate, where the mask is already a texture. This replaced
 *              getAsUint8Array, which was 25.66ms of a 30.34ms frame because
 *              it forced a GPU->CPU sync (SPEC D1).
 *   feather    D3 separable blur, two passes. Submission only.
 *   composite  final draw to the screen. Submission only.
 *   gather     colour sample gather + bounds reduction. Submission only, and
 *              recorded as 0 on the frames it does not run.
 *   colour     CPU clustering and normalisation (D6, D7, D8). Also 0 on the
 *              frames it does not run.
 *   sync       finish(), and zero unless ?sync=1.
 *
 * The two colour phases run at a few Hz against a 30fps loop, so they are
 * recorded as zero on skipped frames rather than averaged over their own
 * invocations. Mixing the two denominators is what made `unaccounted` go
 * negative when landmarks were added — see the camera-testing skill. The
 * per-invocation costs are reported separately in the diagnostics strip.
 *
 * The hazard, restated because it still applies: GL calls queue work, they do
 * not complete it, so `feather` and `composite` measure submission. The real
 * GPU cost lands in `sync` when ?sync=1 is on, and is otherwise invisible here
 * — visible only in the frame interval.
 */
export const PHASE_NAMES = [
  'iteration',
  'inference',
  'landmarks',
  'texture',
  'feather',
  'reduce',
  'composite',
  'gather',
  'colour',
  'sync',
] as const;

export type PhaseName = (typeof PHASE_NAMES)[number];

export interface PhaseSnapshot {
  mean: number;
  worst: number;
}

export type PhaseReport = Record<PhaseName, PhaseSnapshot>;

export class PhaseTimer {
  private readonly stats: Record<PhaseName, Stat>;

  constructor() {
    const stats = {} as Record<PhaseName, Stat>;
    for (const name of PHASE_NAMES) {
      stats[name] = new Stat();
    }
    this.stats = stats;
  }

  record(phase: PhaseName, ms: number): void {
    this.stats[phase].push(ms);
  }

  snapshot(): PhaseReport {
    const report = {} as PhaseReport;
    for (const name of PHASE_NAMES) {
      report[name] = { mean: this.stats[name].mean, worst: this.stats[name].worst };
    }
    return report;
  }
}

/** Time not claimed by any measured phase. Should be near zero; if not, something is missing. */
export function unaccountedMs(report: PhaseReport): number {
  const parts =
    report.inference.mean +
    report.landmarks.mean +
    report.texture.mean +
    report.feather.mean +
    report.reduce.mean +
    report.composite.mean +
    report.gather.mean +
    report.colour.mean +
    report.sync.mean;
  return report.iteration.mean - parts;
}
