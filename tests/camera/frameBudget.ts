import type { Page } from '@playwright/test';
import type { FrameBudgetReport } from '../../src/mirror/frameBudget';

/**
 * Reading the frame budget, and tracing what the page's own timers cannot see.
 *
 * Not a spec file. Used by the frame-rate gate and the sustained run.
 *
 * `frameBudget` (src/mirror/frameBudget.ts) splits each loop interval into the
 * loop body and the gap before the next iteration. The gap is where GC, React
 * commits and style/layout land, and a page cannot time GC. So a short Chrome
 * trace is taken as well, and summarised per thread. The trace is started only
 * after the frame rate and budget have been read, because tracing has a cost of
 * its own; the frame rate during the trace is printed beside it so that cost is
 * visible rather than assumed.
 */

async function diag(page: Page, name: string): Promise<string> {
  const value = await page.getAttribute(`[data-diag="${name}"]`, 'data-value');
  if (value === null) throw new Error(`Diagnostic "${name}" not present in the DOM.`);
  return value;
}

export async function readFrameBudget(page: Page): Promise<FrameBudgetReport> {
  const raw = await diag(page, 'frameBudget');
  if (raw === '') throw new Error('frameBudget has not been published yet.');
  return JSON.parse(raw) as FrameBudgetReport;
}

const f = (value: number, digits = 2): string => value.toFixed(digits);

/** One block of rows, labelled, for a console report. */
export function formatBudget(label: string, fps: number, budget: FrameBudgetReport): string[] {
  const { stages, gpu, react } = budget;
  const stageList = Object.entries(stages)
    .map(([name, ms]) => `${name} ${f(ms)}`)
    .join(', ');
  return [
    `  ${label}: fps ${f(fps, 1)} | loop ${f(budget.loopHz, 1)}/s | clock ticks ${f(budget.tickHz, 1)}/s` +
      ` | ${budget.frames} frames over ${f(budget.spanMs / 1000, 1)}s`,
    `    interval ${f(budget.interval.mean)} (p50 ${f(budget.interval.p50)}, p95 ${f(budget.interval.p95)},` +
      ` worst ${f(budget.interval.worst)}) = body ${f(budget.body.mean)} (p95 ${f(budget.body.p95)})` +
      ` + gap ${f(budget.gap.mean)} (p95 ${f(budget.gap.p95)}, worst ${f(budget.gap.worst)})`,
    `    body stages (CPU ms/frame): ${stageList}, unclaimed ${f(budget.unclaimed)};` +
      ` of which readback ${f(budget.readback)} (${f(budget.readbackCopiesPerSec, 1)} copies/s)`,
    `    GPU ms/frame: ` +
      (gpu === null
        ? 'unavailable'
        : Object.entries(gpu)
            .map(([slot, ms]) => `${slot} ${f(ms)}`)
            .join(', ')),
    `    React commits: ` +
      (react === null
        ? 'no profiler data'
        : `${f(react.commitsPerSec, 1)}/s, ${f(react.msPerSec, 1)} ms/s, worst ${f(react.worst)}`),
  ];
}

interface TraceEvent {
  readonly name: string;
  readonly cat?: string;
  readonly ph: string;
  readonly pid: number;
  readonly tid: number;
  readonly ts: number;
  readonly dur?: number;
  readonly args?: {
    readonly name?: string;
    readonly data?: {
      readonly url?: string;
      readonly frames?: readonly { processId: number; url: string }[];
    };
  };
}

/** Milliseconds per second of wall time, per thread. */
export interface TraceSummary {
  seconds: number;
  renderer: {
    busy: number;
    animationFrame: number;
    gc: number;
    gcPerSec: number;
    majorGcPerSec: number;
    scriptOutsideAnimationFrame: number;
    styleLayoutPaint: number;
    /** Busy time not in any of the above. GC is not subtracted: it nests inside the others. */
    other: number;
    /** Where the script outside animation frames came from, by URL, ms/s. */
    topScripts: string;
  };
  rendererCompositor: number;
  gpuMain: number;
  viz: number;
}

const STYLE_LAYOUT_PAINT = new Set([
  'UpdateLayoutTree',
  'Layout',
  'PrePaint',
  'Paint',
  'Layerize',
  'Commit',
  'UpdateLayer',
  'HitTest',
  'IntersectionObserverController::computeIntersections',
]);

const CATEGORIES = [
  'toplevel',
  'devtools.timeline',
  'disabled-by-default-devtools.timeline',
  'v8',
  'disabled-by-default-v8.gc',
];

/** Total length of the union of [start, end) intervals. */
function unionMs(intervals: [number, number][]): number {
  const sorted = [...intervals].sort((a, b) => a[0] - b[0]);
  let total = 0;
  let start = -Infinity;
  let end = -Infinity;
  for (const [s, e] of sorted) {
    if (s > end) {
      if (end > start) total += end - start;
      start = s;
      end = e;
    } else if (e > end) {
      end = e;
    }
  }
  if (end > start) total += end - start;
  return total / 1000;
}

function inside(ts: number, spans: [number, number][]): boolean {
  // spans sorted by start and non-overlapping (animation frames do not nest).
  let lo = 0;
  let hi = spans.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (spans[mid][1] <= ts) lo = mid + 1;
    else if (spans[mid][0] > ts) hi = mid - 1;
    else return true;
  }
  return false;
}

/** Trace the whole browser for `ms` and summarise the page's renderer and the GPU process. */
export async function traceWindow(page: Page, ms: number): Promise<TraceSummary> {
  const browser = page.context().browser();
  if (browser === null) throw new Error('No browser to trace.');
  await browser.startTracing(page, { categories: CATEGORIES });
  await page.waitForTimeout(ms);
  const buffer = await browser.stopTracing();
  const parsed = JSON.parse(buffer.toString()) as { traceEvents: TraceEvent[] } | TraceEvent[];
  const events = Array.isArray(parsed) ? parsed : parsed.traceEvents;

  const threadName = new Map<string, string>();
  const processName = new Map<number, string>();
  let rendererPid = -1;
  for (const event of events) {
    if (event.name === 'thread_name' && event.args?.name !== undefined) {
      threadName.set(`${event.pid}:${event.tid}`, event.args.name);
    } else if (event.name === 'process_name' && event.args?.name !== undefined) {
      processName.set(event.pid, event.args.name);
    } else if (event.name === 'TracingStartedInBrowser') {
      const frame = event.args?.data?.frames?.find((candidate) => candidate.url.startsWith('http'));
      if (frame !== undefined) rendererPid = frame.processId;
    }
  }
  const gpuPid = [...processName].find(([, name]) => name === 'GPU Process')?.[0] ?? -1;
  const threadOf = (pid: number, name: string): string | undefined =>
    [...threadName].find(([key, value]) => value === name && key.startsWith(`${pid}:`))?.[0];
  const rendererMain = threadOf(rendererPid, 'CrRendererMain');
  const rendererCompositor = threadOf(rendererPid, 'Compositor');
  const gpuMain = threadOf(gpuPid, 'CrGpuMain');
  const viz = threadOf(gpuPid, 'VizCompositorThread');

  const byThread = new Map<string, TraceEvent[]>();
  let first = Infinity;
  let last = -Infinity;
  for (const event of events) {
    if (event.ph !== 'X' || event.dur === undefined) continue;
    const key = `${event.pid}:${event.tid}`;
    const list = byThread.get(key) ?? [];
    list.push(event);
    byThread.set(key, list);
    if (key === rendererMain) {
      first = Math.min(first, event.ts);
      last = Math.max(last, event.ts + event.dur);
    }
  }
  const seconds = Number.isFinite(first) ? (last - first) / 1e6 : ms / 1000;
  const perSec = (value: number): number => value / seconds;

  const busy = (key: string | undefined): number => {
    if (key === undefined) return 0;
    const tasks = (byThread.get(key) ?? []).filter(
      (event) => event.name === 'RunTask' || event.name === 'Scheduler::RunTask',
    );
    return perSec(unionMs(tasks.map((event) => [event.ts, event.ts + (event.dur ?? 0)])));
  };

  const main = rendererMain === undefined ? [] : (byThread.get(rendererMain) ?? []);
  const frames: [number, number][] = main
    .filter((event) => event.name === 'FireAnimationFrame')
    .map((event): [number, number] => [event.ts, event.ts + (event.dur ?? 0)])
    .sort((a, b) => a[0] - b[0]);
  const sum = (list: TraceEvent[]): number => list.reduce((total, event) => total + (event.dur ?? 0), 0) / 1000;

  const gcEvents = main.filter((event) => event.name === 'MinorGC' || event.name === 'MajorGC');
  const outside = main.filter((event) => event.name === 'FunctionCall' && !inside(event.ts, frames));
  const byUrl = new Map<string, number>();
  for (const event of outside) {
    const url = (event.args?.data?.url ?? '(none)').replace(/^https?:\/\/[^/]+/, '').replace(/\?.*$/, '');
    byUrl.set(url, (byUrl.get(url) ?? 0) + (event.dur ?? 0) / 1000);
  }
  const topScripts = [...byUrl]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([url, total]) => `${url} ${f(perSec(total), 1)}`)
    .join('; ');

  const rendererBusy = busy(rendererMain);
  const animationFrame = perSec(sum(main.filter((event) => event.name === 'FireAnimationFrame')));
  const scriptOutside = perSec(sum(outside));
  const styleLayoutPaint = perSec(sum(main.filter((event) => STYLE_LAYOUT_PAINT.has(event.name))));

  return {
    seconds,
    renderer: {
      busy: rendererBusy,
      animationFrame,
      gc: perSec(sum(gcEvents)),
      gcPerSec: perSec(gcEvents.length),
      majorGcPerSec: perSec(gcEvents.filter((event) => event.name === 'MajorGC').length),
      scriptOutsideAnimationFrame: scriptOutside,
      styleLayoutPaint,
      other: rendererBusy - animationFrame - scriptOutside - styleLayoutPaint,
      topScripts,
    },
    rendererCompositor: busy(rendererCompositor),
    gpuMain: busy(gpuMain),
    viz: busy(viz),
  };
}

export function formatTrace(label: string, fps: number, trace: TraceSummary): string[] {
  const r = trace.renderer;
  return [
    `  ${label} (traced ${f(trace.seconds, 1)}s, fps during trace ${f(fps, 1)}), ms per second:`,
    `    renderer main busy ${f(r.busy, 0)} = rAF callbacks ${f(r.animationFrame, 0)}` +
      ` + script outside rAF ${f(r.scriptOutsideAnimationFrame, 0)}` +
      ` + style/layout/paint ${f(r.styleLayoutPaint, 0)} + other ${f(r.other, 0)}`,
    `    GC ${f(r.gc, 1)} (${f(r.gcPerSec, 1)}/s, major ${f(r.majorGcPerSec, 2)}/s), nested in the above`,
    `    script outside rAF by URL: ${r.topScripts === '' ? 'none' : r.topScripts}`,
    `    renderer compositor busy ${f(trace.rendererCompositor, 0)} | GPU main busy ${f(trace.gpuMain, 0)}` +
      ` | viz busy ${f(trace.viz, 0)}`,
  ];
}
