import type { GpuSlot } from '../pipeline/gpuProbe';

/**
 * Where a frame's wall time goes, including the part outside the loop.
 *
 * The phase table (phases.ts) splits the loop body. It cannot see the time
 * BETWEEN loop iterations, and that is where a frame rate can fall while every
 * stage inside the body stays the same: the fixed 24fps gate read 26.2fps and
 * 22.1fps at the same 24ms of GPU inference. So each iteration is recorded as
 *
 *   interval = start of this iteration - start of the previous one
 *            = previous body + gap
 *
 * and the gap is what nothing else measured: other main-thread work (React
 * commits, GC, style and layout), clock ticks that found no new video frame,
 * and waiting for vsync.
 *
 * Stages are CPU wall time. GL stages measure submission unless a driver
 * blocks inside them, which is exactly when they are interesting; the GPU
 * side comes from GpuTimer and is reported beside them.
 *
 * Report-only. Nothing asserts on it.
 */

export const STAGE_NAMES = [
  'landmarks',
  'inference',
  'texture',
  'upload',
  'pass1',
  'pass2',
  'pass3',
  'reduce',
  'gather',
  'colour',
  'afterCallback',
] as const;

export type StageName = (typeof STAGE_NAMES)[number];
export type FrameStages = Record<StageName, number>;

export function emptyStages(): FrameStages {
  return Object.fromEntries(STAGE_NAMES.map((name) => [name, 0])) as FrameStages;
}

/** Trailing window the report covers. Long enough to hold several GCs and React commits. */
const WINDOW_MS = 5000;

interface Row {
  readonly at: number;
  readonly interval: number;
  readonly body: number;
  readonly gap: number;
  readonly ticks: number;
  readonly readbackMs: number;
  readonly readbackCopies: number;
  readonly stages: FrameStages;
}

export interface Spread {
  mean: number;
  p50: number;
  p95: number;
  worst: number;
}

export interface FrameBudgetReport {
  /** Loop iterations in the window, and the wall time they span. */
  frames: number;
  spanMs: number;
  loopHz: number;
  /** Clock callbacks per second, skipped ones included. */
  tickHz: number;
  interval: Spread;
  body: Spread;
  gap: Spread;
  /** Mean ms per iteration. */
  stages: FrameStages;
  /** Body minus the stages: work nobody claims, inside the loop. */
  unclaimed: number;
  /** Mean ms per iteration inside AsyncReadback.poll. Part of reduce/gather/colour, not beside them. */
  readback: number;
  readbackCopiesPerSec: number;
  /** React commits of the Mirror view, from its Profiler. Null outside a dev build. */
  react: { commitsPerSec: number; msPerSec: number; worst: number } | null;
  /** Mean GPU ms per span, from GpuTimer. Null without timer queries. */
  gpu: Record<GpuSlot | 'render', number> | null;
}

function spread(values: number[]): Spread {
  if (values.length === 0) return { mean: 0, p50: 0, p95: 0, worst: 0 };
  const sorted = [...values].sort((a, b) => a - b);
  const at = (q: number): number => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
  return {
    mean: sorted.reduce((a, b) => a + b, 0) / sorted.length,
    p50: at(0.5),
    p95: at(0.95),
    worst: sorted[sorted.length - 1],
  };
}

/** React Profiler commits, pushed from App.tsx. Kept here so the loop does not import React. */
const commits: { at: number; ms: number }[] = [];
let profilerSeen = false;

export function recordCommit(ms: number): void {
  profilerSeen = true;
  const at = performance.now();
  commits.push({ at, ms });
  while (commits.length > 0 && at - commits[0].at > WINDOW_MS) commits.shift();
}

export class FrameBudget {
  private readonly rows: Row[] = [];
  private lastStart = -1;
  private lastBody = 0;
  private lastTicks = 0;

  record(
    start: number,
    body: number,
    ticks: number,
    stages: FrameStages,
    readback: { ms: number; copies: number },
  ): void {
    if (this.lastStart >= 0) {
      const interval = start - this.lastStart;
      this.rows.push({
        at: start,
        interval,
        body: this.lastBody,
        gap: interval - this.lastBody,
        ticks: ticks - this.lastTicks,
        readbackMs: readback.ms,
        readbackCopies: readback.copies,
        stages,
      });
      while (this.rows.length > 0 && start - this.rows[0].at > WINDOW_MS) this.rows.shift();
    }
    this.lastStart = start;
    this.lastBody = body;
    this.lastTicks = ticks;
  }

  report(gpu: Record<GpuSlot | 'render', { mean: number }> | null): FrameBudgetReport {
    const { rows } = this;
    const n = rows.length;
    const spanMs = rows.reduce((total, row) => total + row.interval, 0);
    const perSec = (total: number): number => (spanMs > 0 ? (total * 1000) / spanMs : 0);

    const stages = emptyStages();
    for (const row of rows) {
      for (const name of STAGE_NAMES) stages[name] += row.stages[name] / n;
    }
    // Stages are recorded for the iteration that ran them; `body` in a row is
    // the previous iteration's, so compare like with like over the window.
    const bodyMean = n === 0 ? 0 : rows.reduce((total, row) => total + row.body, 0) / n;
    const claimed = STAGE_NAMES.reduce((total, name) => total + stages[name], 0);

    const windowStart = n === 0 ? 0 : rows[0].at - rows[0].interval;
    const inWindow = commits.filter((commit) => commit.at >= windowStart);

    return {
      frames: n,
      spanMs,
      loopHz: perSec(n),
      tickHz: perSec(rows.reduce((total, row) => total + row.ticks, 0)),
      interval: spread(rows.map((row) => row.interval)),
      body: spread(rows.map((row) => row.body)),
      gap: spread(rows.map((row) => row.gap)),
      stages,
      unclaimed: bodyMean - claimed,
      readback: n === 0 ? 0 : rows.reduce((total, row) => total + row.readbackMs, 0) / n,
      readbackCopiesPerSec: perSec(rows.reduce((total, row) => total + row.readbackCopies, 0)),
      react: profilerSeen
        ? {
            commitsPerSec: perSec(inWindow.length),
            msPerSec: perSec(inWindow.reduce((total, commit) => total + commit.ms, 0)),
            worst: inWindow.reduce((worst, commit) => Math.max(worst, commit.ms), 0),
          }
        : null,
      gpu:
        gpu === null
          ? null
          : (Object.fromEntries(Object.entries(gpu).map(([slot, stat]) => [slot, stat.mean])) as Record<
              GpuSlot | 'render',
              number
            >),
    };
  }
}
