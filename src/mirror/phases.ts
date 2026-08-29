import { Stat } from '../shared/stat';

/**
 * Where a frame's time goes.
 *
 *   iteration  everything below, plus whatever segmentForVideo does after our
 *              callback returns. Sum the rest and subtract to find time nobody
 *              is claiming.
 *   inference  segmentForVideo entry to callback entry. Video upload + model.
 *   readback   getAsUint8Array(). GPU->CPU sync plus a 307,200-byte allocation.
 *   extract    the Uint8 -> Float32 loop over every mask pixel.
 *   alpha      the Float32 -> alpha byte loop, inside the overlay.
 *   blit       putImageData plus two drawImage calls, inside the overlay.
 *
 * A hazard worth stating, because it will otherwise be read wrong: GPU work is
 * asynchronous. drawImage returns once the command is queued, not once it is
 * done, so `blit` measures submission and the real cost surfaces later — most
 * likely inside the NEXT frame's `readback`, which forces a sync. A high
 * readback number is therefore not proof that readback is expensive. That is
 * what ?overlay=off is for: if disabling the overlay drops readback too, the
 * readback figure was carrying the overlay's GPU work.
 */
export const PHASE_NAMES = [
  'iteration',
  'inference',
  'readback',
  'extract',
  'alpha',
  'blit',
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
    report.readback.mean +
    report.extract.mean +
    report.alpha.mean +
    report.blit.mean;
  return report.iteration.mean - parts;
}
