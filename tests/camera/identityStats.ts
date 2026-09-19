import type { Page } from '@playwright/test';
import { diag, diagNumber } from './displayHarness';

export const MEASURED = ['windowOffsetLow', 'windowOffsetHigh', 'clampedSides', 'clampedRight'] as const;

/**
 * The D12 identity comparison's sampling and statistics, shared by
 * `displayIdentity.spec.ts` (which asserts) and `tests/noise/identityNoise.spec.ts`
 * (which measures the same statistic with nothing planted, to size its limit).
 *
 * Not a spec file. Moved here unchanged; no value changed.
 */

/** Latest-reading samples per phase, spaced past the state publish interval. */
export const SAMPLES = 12;
export const SAMPLE_GAP_MS = 600;

/**
 * Floor on the tolerance, and the whole of it for the clamp rows. Since SPEC 8
 * step 2 those read raw samples against the raw window, so on a frozen frame
 * they are bit-identical from reading to reading: unplanted toggle |d| at most
 * 1.4e-16 over 96 cycles in either phase. A measurement that read the display
 * flag would swap the halves: `clampedLeft` and `clampedRight` differ by
 * 0.08-0.11 on the fixtures checked, and the planted swap moved `clampedSides`
 * by 0.055. 1e-6 is five orders below that.
 */
export const IDENTITY_FLOOR = 1e-6;

/**
 * The assertion's limit per metric, absolute (decided 2026-09-19, SPEC D12).
 *
 * The offsets still carry D6 noise, since they depend on the skin reference.
 * Sized at about 2x the unplanted maximum from `test:cam:noise` run SERIALLY
 * (96 cycles: 1.66e-4 and 4.77e-4), which is why `displayIdentity` runs in the
 * serial phase: three-wide, the one full-phase reading was 3.15e-4 / 6.27e-4,
 * outside anything a noise run reproduced, so a parallel limit would rest on
 * n = 1. Re-planted against these limits (2026-09-19, serial, face 48/48 on
 * all six): the skin-reference plant fails every fixture on `windowOffsetLow`,
 * by 3.8x (`thin-receding-grey`) to 754x (`long-brown`). The 5.2x predicted
 * from the older recorded shifts did not hold on grey.
 *
 * This replaced max(4 SE, 3 x control, floor), which broke on 2 of 96
 * unplanted cycles three-wide, and whose SE is set by a stale first sample
 * when an effect is present rather than by noise (see `settledBlock`).
 */
export const LIMITS: Record<(typeof MEASURED)[number], number> = {
  windowOffsetLow: 3.5e-4,
  windowOffsetHigh: 1.0e-3,
  clampedSides: IDENTITY_FLOOR,
  clampedRight: IDENTITY_FLOOR,
};

/**
 * NOT THE LIMIT since 2026-09-19 (see LIMITS). Kept because the SE and control
 * are still printed beside the statistic.
 *
 * Standard errors allowed between the mirrored and unmirrored means.
 *
 * NOT a range comparison, which is what this first shipped as and why it failed
 * on `thick-straight-dark` with no effect present: readings jitter slightly
 * even on a frozen frame there (the landmarker and the sample grid are not
 * bit-stable), and the range of 24 samples is larger than the range of 16 by
 * construction. A tolerance goes against the sd of the statistic being compared
 * -- here a difference of two means -- not against a spread of its inputs.
 */
export const MAX_SE = 4;

/**
 * Multiple of the no-toggle control difference also allowed.
 *
 * Readings on a frozen frame are autocorrelated -- the landmark path and the
 * face hold carry state from one reading to the next -- so a standard error
 * computed as if they were independent understates the real noise. Measured on
 * `thick-straight-dark`: a no-toggle control of 4.5 SE on `windowOffsetLow`.
 * The control is the noise as it actually is, so the bound takes whichever is
 * larger. A planted left/right swap still cleared it by an order of magnitude
 * (offset 1.66e-3 against a control of 5.9e-5; left clamp 0.055 against 6.3e-4).
 */
export const MAX_CONTROL = 3;

export type Reading = Record<(typeof MEASURED)[number], number>;

export async function readLatest(page: Page): Promise<Reading> {
  const out = {} as Reading;
  for (const name of MEASURED) out[name] = await diagNumber(page, name);
  return out;
}

export interface Block {
  readonly readings: Reading[];
  /**
   * Samples at which a face was present. The D6 skin sample runs only when
   * there is one (`?skinregion=oval`, the default), so a block with no face
   * never exercises that path -- and a skin-path bug cannot move a reading
   * that path never produced. That is how a planted skin bug went unseen on
   * `curly-blonde`; see SPEC D12.
   */
  readonly face: number;
}

export async function sample(page: Page): Promise<Block> {
  const readings: Reading[] = [];
  let face = 0;
  for (let i = 0; i < SAMPLES; i++) {
    readings.push(await readLatest(page));
    if ((await diag(page, 'faceAreaPx')) !== '') face += 1;
    await page.waitForTimeout(SAMPLE_GAP_MS);
  }
  return { readings, face };
}

export function moments(name: keyof Reading, ...sets: Reading[][]): { mean: number; variance: number; n: number } {
  const values = sets.flat().map((r) => r[name]);
  const n = values.length;
  const mean = values.reduce((a, b) => a + b, 0) / n;
  const variance = values.reduce((a, b) => a + (b - mean) * (b - mean), 0) / Math.max(1, n - 1);
  return { mean, variance, n };
}

/** Difference of two means and its standard error. */
export function compare(
  name: keyof Reading,
  left: Reading[][],
  right: Reading[][],
): { diff: number; se: number } {
  const a = moments(name, ...left);
  const b = moments(name, ...right);
  return { diff: Math.abs(a.mean - b.mean), se: Math.sqrt(a.variance / a.n + b.variance / b.n) };
}

/** The four sampling blocks: a1 and a2 mirrored, b unmirrored, c mirrored again. */
export interface Blocks {
  readonly a1: Block;
  readonly a2: Block;
  readonly b: Block;
  readonly c: Block;
}

export interface MetricCheck {
  /** |mean(a2, c) - mean(b)|: what the toggle moved. */
  readonly toggle: number;
  readonly se: number;
  /** |mean(a1) - mean(a2)|: the same comparison with no toggle between. */
  readonly control: number;
  /** What the assertion allows: LIMITS[name]. */
  readonly limit: number;
}

/**
 * A block after a toggle without its first sample, which can still describe
 * the view before the toggle: with the skin plant on `long-brown` that one
 * sample carried the whole shift (SPEC D12).
 */
export function settledBlock(block: Block): Reading[] {
  return block.readings.slice(1);
}

/**
 * The statistic displayIdentity.spec.ts asserts on, per metric. Blocks b and c
 * each follow a toggle, so both drop their first sample.
 */
export function checkMetric(name: keyof Reading, blocks: Blocks): MetricCheck {
  const { diff, se } = compare(name, [blocks.a2.readings, settledBlock(blocks.c)], [settledBlock(blocks.b)]);
  const control = compare(name, [blocks.a1.readings], [blocks.a2.readings]).diff;
  return { toggle: diff, se, control, limit: LIMITS[name] };
}
