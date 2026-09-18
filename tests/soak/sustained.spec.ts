import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { FIXTURES, fixtureExists } from '../camera/fixtures';
import { diag, diagNumber } from '../camera/displayHarness';
import { formatBudget, formatTrace, readFrameBudget, traceWindow } from '../camera/frameBudget';
import type { FrameBudgetReport } from '../../src/mirror/frameBudget';

/**
 * Mirror with chestnut, five minutes continuous, on the baseline fixture.
 * REPORT-ONLY: nothing here is a gate yet.
 *
 *   npm run test:cam:soak
 *
 * Every minute it prints the frame rate, the frame budget (src/mirror/frameBudget.ts),
 * GL object counts, the JS heap, and a short trace. The question is whether
 * anything grows with time on one page: a stage, the heap, or the number of
 * live GL objects. A leak shows as a count that climbs minute on minute.
 *
 * GPU MEMORY IS NOT AVAILABLE from a page: WebGL has no query for it. What is
 * printed instead is a count of live GL objects of each kind, and an ESTIMATE
 * of texture memory from the sizes passed to texImage2D/texStorage2D (level 0,
 * mipmaps not counted). Both are counted by wrapping the WebGL2 prototype, so
 * they include MediaPipe's objects as well as ours.
 */

const MINUTES = 5;
const SAMPLE_EVERY_MS = 5000;
/** Taken at the end of each minute, after that minute's samples. */
const TRACE_MS = 3000;

interface GlCounts {
  live: Record<string, number>;
  textureMB: number;
}

declare global {
  interface Window {
    __glCounts?: () => GlCounts;
  }
}

/** Count live WebGL objects and estimate texture bytes. Installed before the app loads. */
async function installGlCounter(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const proto = WebGL2RenderingContext.prototype as unknown as Record<string, (...args: unknown[]) => unknown>;
    const live: Record<string, Set<unknown>> = {};
    const pairs: [string, string, string][] = [
      ['texture', 'createTexture', 'deleteTexture'],
      ['buffer', 'createBuffer', 'deleteBuffer'],
      ['framebuffer', 'createFramebuffer', 'deleteFramebuffer'],
      ['renderbuffer', 'createRenderbuffer', 'deleteRenderbuffer'],
      ['query', 'createQuery', 'deleteQuery'],
      ['sync', 'fenceSync', 'deleteSync'],
      ['program', 'createProgram', 'deleteProgram'],
      ['shader', 'createShader', 'deleteShader'],
      ['vertexArray', 'createVertexArray', 'deleteVertexArray'],
    ];
    for (const [kind, create, remove] of pairs) {
      const set = new Set<unknown>();
      live[kind] = set;
      const originalCreate = proto[create];
      const originalRemove = proto[remove];
      proto[create] = function (this: unknown, ...args: unknown[]) {
        const made = originalCreate.apply(this, args);
        if (made !== null) set.add(made);
        return made;
      };
      proto[remove] = function (this: unknown, ...args: unknown[]) {
        set.delete(args[0]);
        return originalRemove.apply(this, args);
      };
    }

    // Texture bytes, level 0 only, from the bound TEXTURE_2D of the active unit.
    const BYTES: Record<number, number> = {
      0x1908: 4, 0x8058: 4, 0x1907: 3, 0x8051: 3, 0x8229: 1, 0x822b: 2, 0x822e: 4, 0x822d: 2,
      0x8814: 16, 0x881a: 8, 0x8815: 12, 0x881b: 6, 0x88f0: 4, 0x81a6: 3, 0x81a5: 2, 0x8cac: 4,
    };
    const size = new Map<unknown, number>();
    const bound = new WeakMap<object, Map<number, unknown>>();
    const unit = new WeakMap<object, number>();
    const originalActive = proto.activeTexture;
    proto.activeTexture = function (this: object, ...args: unknown[]) {
      unit.set(this, args[0] as number);
      return originalActive.apply(this, args);
    };
    const originalBind = proto.bindTexture;
    proto.bindTexture = function (this: object, ...args: unknown[]) {
      if (args[0] === 0x0de1) {
        const map = bound.get(this) ?? new Map<number, unknown>();
        map.set(unit.get(this) ?? 0x84c0, args[1]);
        bound.set(this, map);
      }
      return originalBind.apply(this, args);
    };
    const current = (gl: object): unknown => bound.get(gl)?.get(unit.get(gl) ?? 0x84c0);
    const record = (gl: object, level: unknown, format: unknown, w: unknown, h: unknown): void => {
      if (level !== 0 || typeof w !== 'number' || typeof h !== 'number') return;
      const texture = current(gl);
      if (texture === undefined || texture === null) return;
      size.set(texture, w * h * (BYTES[format as number] ?? 4));
    };
    const originalImage = proto.texImage2D;
    proto.texImage2D = function (this: object, ...args: unknown[]) {
      if (args[0] === 0x0de1) {
        if (args.length >= 8 && typeof args[3] === 'number') {
          record(this, args[1], args[2], args[3], args[4]);
        } else {
          const source = args[5] as { videoWidth?: number; videoHeight?: number; width?: number; height?: number };
          record(this, args[1], args[2], source.videoWidth || source.width, source.videoHeight || source.height);
        }
      }
      return originalImage.apply(this, args);
    };
    const originalStorage = proto.texStorage2D;
    proto.texStorage2D = function (this: object, ...args: unknown[]) {
      if (args[0] === 0x0de1) record(this, 0, args[2], args[3], args[4]);
      return originalStorage.apply(this, args);
    };
    const originalDelete = proto.deleteTexture;
    proto.deleteTexture = function (this: object, ...args: unknown[]) {
      size.delete(args[0]);
      return originalDelete.apply(this, args);
    };

    window.__glCounts = () => {
      let bytes = 0;
      for (const [texture, value] of size) if (live.texture.has(texture)) bytes += value;
      return {
        live: Object.fromEntries(Object.entries(live).map(([kind, set]) => [kind, set.size])),
        textureMB: bytes / 1024 / 1024,
      };
    };
  });
}

interface Sample {
  fps: number;
  budget: FrameBudgetReport;
}

const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length === 0 ? Number.NaN : sorted[Math.floor(sorted.length / 2)];
};

/** Means of the sampled budgets, so a minute is summarised by one budget-shaped row. */
function meanBudget(samples: Sample[]): FrameBudgetReport {
  const mean = (pick: (budget: FrameBudgetReport) => number): number =>
    samples.reduce((total, sample) => total + pick(sample.budget), 0) / samples.length;
  const spreadOf = (pick: (budget: FrameBudgetReport) => FrameBudgetReport['interval']) => ({
    mean: mean((b) => pick(b).mean),
    p50: mean((b) => pick(b).p50),
    p95: mean((b) => pick(b).p95),
    worst: Math.max(...samples.map((sample) => pick(sample.budget).worst)),
  });
  const first = samples[0].budget;
  return {
    frames: samples.reduce((total, sample) => total + sample.budget.frames, 0),
    spanMs: samples.reduce((total, sample) => total + sample.budget.spanMs, 0),
    loopHz: mean((b) => b.loopHz),
    tickHz: mean((b) => b.tickHz),
    interval: spreadOf((b) => b.interval),
    body: spreadOf((b) => b.body),
    gap: spreadOf((b) => b.gap),
    stages: Object.fromEntries(
      Object.keys(first.stages).map((name) => [
        name,
        mean((b) => b.stages[name as keyof FrameBudgetReport['stages']]),
      ]),
    ) as FrameBudgetReport['stages'],
    unclaimed: mean((b) => b.unclaimed),
    readback: mean((b) => b.readback),
    readbackCopiesPerSec: mean((b) => b.readbackCopiesPerSec),
    react:
      first.react === null
        ? null
        : {
            commitsPerSec: mean((b) => b.react?.commitsPerSec ?? 0),
            msPerSec: mean((b) => b.react?.msPerSec ?? 0),
            worst: Math.max(...samples.map((sample) => sample.budget.react?.worst ?? 0)),
          },
    gpu:
      first.gpu === null
        ? null
        : (Object.fromEntries(
            Object.keys(first.gpu).map((slot) => [slot, mean((b) => b.gpu?.[slot as keyof typeof b.gpu] ?? 0)]),
          ) as FrameBudgetReport['gpu']),
  };
}

test('five minutes of chestnut on the baseline fixture', async ({ page }, testInfo) => {
  const fixture = FIXTURES.find((candidate) => candidate.name === testInfo.project.name);
  test.skip(fixture === undefined || !fixtureExists(fixture), 'baseline fixture footage is not present');

  await installGlCounter(page);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  const heap = async (): Promise<{ usedMB: number; nodes: number; listeners: number }> => {
    const { metrics } = await cdp.send('Performance.getMetrics');
    const get = (name: string): number => metrics.find((metric) => metric.name === name)?.value ?? Number.NaN;
    return {
      usedMB: get('JSHeapUsedSize') / 1024 / 1024,
      nodes: get('Nodes'),
      listeners: get('JSEventListeners'),
    };
  };
  const gl = async (): Promise<GlCounts> => {
    const counts = await page.evaluate(() => window.__glCounts?.());
    if (counts === undefined) throw new Error('GL counter was not installed');
    return counts;
  };
  const formatGl = (counts: GlCounts): string =>
    `GL live ${Object.entries(counts.live)
      .map(([kind, n]) => `${kind} ${n}`)
      .join(', ')}; textures ~${counts.textureMB.toFixed(1)} MB (estimate)`;

  await page.goto('/?diag=1');
  await page.getByRole('button', { name: 'Turn on camera' }).click();
  await page.waitForSelector('[data-mirror-phase="running"]', { timeout: 60_000 });
  await expect.poll(async () => diag(page, 'recolourRange'), { timeout: 30_000 }).not.toBe('');
  await page.getByRole('button', { name: 'Chestnut', exact: true }).click();
  await expect.poll(async () => diag(page, 'drawnTargetId')).toBe('chestnut');

  const startHeap = await heap();
  const startGl = await gl();
  const rows: string[] = [];
  const print = (lines: string[]): void => {
    rows.push(...lines);
    // eslint-disable-next-line no-console
    console.log(lines.join('\n'));
  };
  print([
    `--- sustained: ${testInfo.project.name}, chestnut, ${MINUTES} min, sample every ${SAMPLE_EVERY_MS / 1000}s ---`,
    `  start: heap ${startHeap.usedMB.toFixed(1)} MB, DOM nodes ${startHeap.nodes}, listeners ${startHeap.listeners}`,
    `  start: ${formatGl(startGl)}`,
  ]);

  const summary: string[] = ['  minute | fps med (min) | interval | body | gap | readback | GPU inf | heap MB | textures | MB'];
  for (let minute = 1; minute <= MINUTES; minute++) {
    const minuteEnd = Date.now() + 60_000 - TRACE_MS;
    const samples: Sample[] = [];
    while (Date.now() < minuteEnd) {
      await page.waitForTimeout(SAMPLE_EVERY_MS);
      samples.push({ fps: await diagNumber(page, 'fps'), budget: await readFrameBudget(page) });
    }
    const fpsBeforeTrace = await diagNumber(page, 'fps');
    const trace = await traceWindow(page, TRACE_MS);
    const fpsDuringTrace = await diagNumber(page, 'fps');
    const nowHeap = await heap();
    const nowGl = await gl();
    const fps = samples.map((sample) => sample.fps);
    const budget = meanBudget(samples);
    print([
      `minute ${minute}: fps median ${median(fps).toFixed(1)}, min ${Math.min(...fps).toFixed(1)}, ` +
        `max ${Math.max(...fps).toFixed(1)} over ${samples.length} samples`,
      ...formatBudget(`minute ${minute} budget (mean of samples)`, median(fps), budget),
      ...formatTrace(`minute ${minute} trace (fps before ${fpsBeforeTrace.toFixed(1)})`, fpsDuringTrace, trace),
      `  heap ${nowHeap.usedMB.toFixed(1)} MB, DOM nodes ${nowHeap.nodes}, listeners ${nowHeap.listeners}`,
      `  ${formatGl(nowGl)}`,
    ]);
    summary.push(
      `  ${String(minute).padStart(6)} | ${median(fps).toFixed(1)} (${Math.min(...fps).toFixed(1)})`.padEnd(25) +
        ` | ${budget.interval.mean.toFixed(1)} | ${budget.body.mean.toFixed(1)} | ${budget.gap.mean.toFixed(1)}` +
        ` | ${budget.readback.toFixed(2)} | ${budget.gpu?.inference.toFixed(1) ?? 'n/a'}` +
        ` | ${nowHeap.usedMB.toFixed(1)} | ${nowGl.live.texture} | ${nowGl.textureMB.toFixed(1)}`,
    );
  }
  print(['--- per-minute summary ---', ...summary]);
  await testInfo.attach('sustained', { body: rows.join('\n') });
});
