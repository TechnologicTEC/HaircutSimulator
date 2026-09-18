import { expect, test } from '@playwright/test';
import { FIXTURES, fixtureExists } from './fixtures';
import { diag, diagNumber } from './displayHarness';
import { THROTTLED_INFERENCE_MS, medianFps } from './frameRate';
import { formatBudget, formatTrace, readFrameBudget, traceWindow } from './frameBudget';

/**
 * The fixed 24fps gate: the claim that the pipeline runs at camera rate at all.
 * In the gate (`test:cam:fast`) and the full suite.
 *
 * RUNS FIRST, IN A FRESH BROWSER, on purpose. It is the one absolute frame-rate
 * assertion, so it is the one most exposed to where it runs. As the 14th test
 * in one browser it read 22.0fps while the same test alone read 26.2fps, on
 * unchanged code (docs/PROGRESS.md, 2026-09-17). Everything else about frame
 * rate is relative and paired in time (mirror.spec.ts), which cancels position;
 * this cannot, so it controls position instead:
 *
 *   - the file name sorts before every other spec, and the baseline fixture is
 *     the first project, so it is the first test of any run it is part of
 *   - it launches its own browser rather than using the worker's, so nothing
 *     another spec did in that browser can reach it even if the order changes
 *
 * What that does NOT control is the machine: the same fresh test has read
 * 30.0fps at 11.8ms inference and 26.2fps at 24.1ms on the same day. The
 * throttle guard below is what speaks to that, and its threshold is unchanged.
 *
 * After measuring, it prints the frame budget and a short trace. Report-only.
 */

/** Length of the report-only trace taken after measuring. */
const TRACE_MS = 4000;

/** Past startup: the readouts are rolling windows. */
const SETTLE_MS = 5000;

test('holds the fixed 24fps gate on the baseline fixture, first and in a fresh browser', { tag: '@serial' }, async ({
  playwright,
  browserName,
}, testInfo) => {
  const fixture = FIXTURES.find((candidate) => candidate.name === testInfo.project.name);
  if (fixture === undefined) throw new Error(`No fixture manifest entry for project "${testInfo.project.name}".`);
  test.skip(fixture.baseline !== true, 'The frame-rate gate is stated against the baseline clip.');
  test.skip(!fixtureExists(fixture), `${fixture.file} is not present.`);

  // The project's own launch options: the fake camera file is one of them.
  const { launchOptions, headless, baseURL } = testInfo.project.use;
  const browser = await playwright[browserName].launch({ ...launchOptions, headless });
  try {
    const context = await browser.newContext({ baseURL });
    const page = await context.newPage();

    await page.goto('/?diag=1');
    await page.getByRole('button', { name: 'Turn on camera' }).click();
    await page.waitForSelector('[data-mirror-phase="running"]', { timeout: 60_000 });
    await page.waitForTimeout(SETTLE_MS);

    const delegate = await diag(page, 'delegate');
    test.skip(
      delegate !== 'GPU',
      `Delegate fell back to ${delegate}. The frame-rate gate is meaningless under a software ` +
        'rasteriser — it would report a failure about the environment rather than the code.',
    );

    const fps = await medianFps(page);
    const inferenceRaw = await diag(page, 'gpuInference');
    const inference = Number.parseFloat(inferenceRaw);
    const throttled = !Number.isFinite(inference) || inference >= THROTTLED_INFERENCE_MS;

    // Report-only: where the frame time went. Read right after the frame rate,
    // over the same stretch; the trace comes after both because it costs frames.
    const budget = await readFrameBudget(page);
    const fpsBeforeTrace = await diagNumber(page, 'fps');
    const trace = await traceWindow(page, TRACE_MS);
    const fpsDuringTrace = await diagNumber(page, 'fps');
    // Printed on pass as well as failure, so the gate emits its own calibration
    // data (camera-testing skill: calibrate a gate from what the gate emits).
    // eslint-disable-next-line no-console
    console.log(
      [
        `[fps-gate] ${fixture.name} fps ${fps.toFixed(1)} inference ${inferenceRaw} ` +
          `${throttled ? 'throttled: 24fps not evaluated' : 'evaluated against 24'} (fresh browser)`,
        ...formatBudget('budget', fps, budget),
        ...formatTrace(`trace (fps before ${fpsBeforeTrace.toFixed(1)})`, fpsDuringTrace, trace),
      ].join('\n'),
    );

    // Thresholds from the camera-testing skill, measured at 640x480. Unchanged.
    //
    // A collapse to single figures is a real fault in any environment, so the
    // hard floor always applies. The 24fps half is stated only when the GPU
    // is not downclocked. A skipped assertion is printed, not silent.
    expect(fps, `${fps.toFixed(1)}fps is below the hard failure threshold`).toBeGreaterThan(15);
    if (throttled) {
      // eslint-disable-next-line no-console
      console.log(
        `[${fixture.name}] absolute 24fps gate NOT evaluated: GPU inference ` +
          `${Number.isFinite(inference) ? `${inference.toFixed(1)}ms` : 'unavailable'} ` +
          `(>= ${THROTTLED_INFERENCE_MS}ms means downclocked). Measured ${fps.toFixed(1)}fps.`,
      );
      return;
    }
    expect(fps, `${fps.toFixed(1)}fps is below the 24fps gate`).toBeGreaterThanOrEqual(24);
  } finally {
    await browser.close();
  }
});
