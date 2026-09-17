import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import {
  MARKER,
  diag,
  diagNumber,
  FACE_TIMEOUT_MS,
  freezeOnFace,
  installCameraOverlay,
  setTarget,
  setView,
  startCamera,
} from './displayHarness';

/**
 * D12: the display toggle is display only. FULL SUITE ONLY, and it asserts.
 *
 *   npx playwright test displayIdentity
 *
 * Kept out of `test:cam:fast` because it holds a frozen frame for 20s per
 * fixture, which was most of the gate's time. `fullRunReporter` names it as a
 * full-only assertion spec, so a gate run says it did not run.
 *
 * On a frozen frame, the latest window offsets and per-side clamp fractions are
 * sampled mirrored, unmirrored, then mirrored again, and the unmirrored mean is
 * compared with the mirrored one. A no-toggle control is printed beside it. A
 * measurement that read the flag would swap left and right, which on these
 * fixtures is a difference of whole percent, not of noise.
 *
 * WHAT IT HAS BEEN SHOWN TO CATCH, AND WHAT IT HAS NOT. See SPEC D12: a gather
 * that reads the flag (a left/right swap) fails it at 9 SE; a D6 skin sample
 * that reads the flag, planted in the render loop's default `oval` branch, is
 * recorded there with its per-fixture result.
 */

/** The range EMA is 0.1 per reading; at ?colour=10 this is ~200 readings, 0.9^200 ~ 1e-9. */
const FROZEN_SETTLE_MS = 20_000;

/** Latest-reading samples per phase, spaced past the state publish interval. */
const SAMPLES = 12;
const SAMPLE_GAP_MS = 600;

/**
 * Floor on the tolerance, for fixtures where the frozen frame measures
 * bit-identically every reading and the standard error is exactly zero.
 * A measurement that read the display flag would swap the halves:
 * `clampedLeft` and `clampedRight` differ by 0.08-0.11 on the fixtures checked.
 * 1e-6 is five orders below that.
 */
const IDENTITY_FLOOR = 1e-6;

/**
 * Standard errors allowed between the mirrored and unmirrored means.
 *
 * NOT a range comparison, which is what this first shipped as and why it failed
 * on `thick-straight-dark` with no effect present: readings jitter slightly
 * even on a frozen frame there (the landmarker and the sample grid are not
 * bit-stable), and the range of 24 samples is larger than the range of 16 by
 * construction. A tolerance goes against the sd of the statistic being compared
 * -- here a difference of two means -- not against a spread of its inputs.
 */
const MAX_SE = 4;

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
const MAX_CONTROL = 3;

const MEASURED = ['windowOffsetLow', 'windowOffsetHigh', 'clampedSides', 'clampedRight'] as const;
type Reading = Record<(typeof MEASURED)[number], number>;

async function readLatest(page: Page): Promise<Reading> {
  const out = {} as Reading;
  for (const name of MEASURED) out[name] = await diagNumber(page, name);
  return out;
}

interface Block {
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

async function sample(page: Page): Promise<Block> {
  const readings: Reading[] = [];
  let face = 0;
  for (let i = 0; i < SAMPLES; i++) {
    readings.push(await readLatest(page));
    if ((await diag(page, 'faceAreaPx')) !== '') face += 1;
    await page.waitForTimeout(SAMPLE_GAP_MS);
  }
  return { readings, face };
}

function moments(name: keyof Reading, ...sets: Reading[][]): { mean: number; variance: number; n: number } {
  const values = sets.flat().map((r) => r[name]);
  const n = values.length;
  const mean = values.reduce((a, b) => a + b, 0) / n;
  const variance = values.reduce((a, b) => a + (b - mean) * (b - mean), 0) / Math.max(1, n - 1);
  return { mean, variance, n };
}

/** Difference of two means and its standard error. */
function compare(
  name: keyof Reading,
  left: Reading[][],
  right: Reading[][],
): { diff: number; se: number } {
  const a = moments(name, ...left);
  const b = moments(name, ...right);
  return { diff: Math.abs(a.mean - b.mean), se: Math.sqrt(a.variance / a.n + b.variance / b.n) };
}

test('the toggle changes nothing that is measured', async ({ page }, testInfo) => {
  test.setTimeout(150_000 + FACE_TIMEOUT_MS);
  await installCameraOverlay(page, { marker: MARKER });
  // Unguarded: the loop keeps segmenting and measuring the last frame after
  // the stream freezes, so readings keep landing. colour=10 only so the range
  // EMA settles inside the test; the flag under test does not touch cadence.
  await startCamera(page, '?clock=unguarded&colour=10');
  await setTarget(page, 'Chestnut');
  // Only a frame with a face exercises the D6 skin path; see freezeOnFace.
  const freezes = await freezeOnFace(page);
  await page.waitForTimeout(FROZEN_SETTLE_MS);

  // Control: two blocks, no toggle between them.
  const countBefore = Number(await diag(page, 'readingCount'));
  const blockA1 = await sample(page);
  const blockA2 = await sample(page);
  await setView(page, false);
  const blockB = await sample(page);
  await setView(page, true);
  const blockC = await sample(page);
  const blocks = { a1: blockA1, a2: blockA2, b: blockB, c: blockC };
  const [a1, a2, b, c] = [blockA1, blockA2, blockB, blockC].map((block) => block.readings);
  const countAfter = Number(await diag(page, 'readingCount'));

  const rows: string[] = [
    `--- ${testInfo.project.name} ---`,
    `  readings during the check: ${countAfter - countBefore}`,
    `  froze on a face after ${freezes} freeze(s)`,
    `  face present at ${Object.values(blocks).reduce((n, block) => n + block.face, 0)} of ` +
      `${4 * SAMPLES} samples (the D6 skin sample runs only then); per block ` +
      Object.entries(blocks)
        .map(([name, block]) => `${name} ${block.face}/${SAMPLES}`)
        .join(', '),
  ];
  // Reference is mirrored BOTH before and after the unmirrored block, so a
  // slow drift brackets rather than masquerading as an effect.
  for (const name of MEASURED) {
    const control = compare(name, [a1], [a2]);
    const toggled = compare(name, [a2, c], [b]);
    rows.push(
      `  ${name.padEnd(18)} mirrored ${moments(name, a2, c).mean.toFixed(6)}` +
        `  as-others ${moments(name, b).mean.toFixed(6)}` +
        `  control |d| ${control.diff.toExponential(2)} (se ${control.se.toExponential(2)})` +
        `  toggle |d| ${toggled.diff.toExponential(2)} (se ${toggled.se.toExponential(2)})`,
    );
  }
  const report = rows.join('\n');
  // eslint-disable-next-line no-console
  console.log(report);
  await testInfo.attach('display-identity', { body: report });

  // A pass is only a statement about the skin path if that path ran on both
  // sides of the toggle. freezeOnFace confirmed a face on the frozen frame, but
  // the landmarker can still lose it later on the same frame, and then this
  // fails rather than passing blind.
  for (const [name, block] of Object.entries(blocks)) {
    expect(
      block.face,
      `no face in block ${name} on the frozen frame, so the D6 skin sample never ran and a ` +
        `skin-path bug could not be seen
${report}`,
    ).toBeGreaterThan(0);
  }

  // Identity is vacuous if nothing was measured after the toggle. Four phases
  // of ~7s at 10Hz should land well over a hundred readings.
  expect(countAfter - countBefore, `readings stopped on the frozen frame\n${report}`).toBeGreaterThan(50);
  for (const name of MEASURED) {
    const { diff, se } = compare(name, [a2, c], [b]);
    const control = compare(name, [a1], [a2]).diff;
    expect(diff, `${name} moved with the display toggle\n${report}`).toBeLessThanOrEqual(
      Math.max(MAX_SE * se, MAX_CONTROL * control, IDENTITY_FLOOR),
    );
  }
});
