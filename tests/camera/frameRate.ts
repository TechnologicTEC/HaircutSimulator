import type { Page } from '@playwright/test';
import { diagNumber } from './displayHarness';

/**
 * Frame-rate helpers shared by the two frame-rate checks: the relative gate in
 * mirror.spec.ts and the fixed 24fps gate in baselineFrameRate.spec.ts.
 *
 * Not a spec file. Moved here unchanged from mirror.spec.ts when the fixed gate
 * moved to its own file; no value changed.
 */

/** One 1s window can catch a stall; the median of five will not. */
export const FPS_SAMPLES = 5;
export const FPS_SAMPLE_GAP_MS = 600;

/**
 * Inference time above which the machine is treated as downclocked.
 *
 * Clean readings measured 12.2-20.9ms and degraded ones 33-37ms, with well
 * behaved ratios still at 26.4 and 26.9ms. 30 sits in the gap. Timer queries
 * being unavailable counts as throttled: unknown is not the same as fine.
 */
export const THROTTLED_INFERENCE_MS = 30;

/**
 * Median of several frame-rate readings.
 *
 * The readout is a 1s rolling window, so a single read is one window and a
 * single GC pause inside it moves the number several fps. Mask-view readings of
 * 16.1, 17.6 and 18.4fps appeared among otherwise clean 30fps runs before this
 * was added; the median removes them without hiding a sustained drop.
 */
export async function medianFps(page: Page): Promise<number> {
  const samples: number[] = [];
  for (let i = 0; i < FPS_SAMPLES; i++) {
    samples.push(await diagNumber(page, 'fps'));
    if (i < FPS_SAMPLES - 1) await page.waitForTimeout(FPS_SAMPLE_GAP_MS);
  }
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)];
}
