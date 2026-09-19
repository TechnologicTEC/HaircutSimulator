import { expect, test } from '@playwright/test';
import {
  MARKER,
  diag,
  FACE_TIMEOUT_MS,
  freezeOnFace,
  installCameraOverlay,
  setTarget,
  setView,
  startCamera,
  FROZEN_SETTLE_MS,
} from './displayHarness';
import { MEASURED, SAMPLES, checkMetric, compare, moments, sample } from './identityStats';

/**
 * D12: the display toggle is display only. FULL SUITE ONLY, and it asserts.
 *
 *   npx playwright test displayIdentity
 *
 * Kept out of `test:cam:fast` because it holds a frozen frame for 13s per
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

// @serial: its offset limits were sized on the serial phase's noise, and the
// parallel phase produced a reading outside any noise run (identityStats LIMITS).
test('the toggle changes nothing that is measured', { tag: '@serial' }, async ({ page }, testInfo) => {
  test.setTimeout(150_000 + FACE_TIMEOUT_MS);
  await installCameraOverlay(page, { marker: MARKER });
  // Unguarded: the loop keeps segmenting and measuring the last frame after
  // the stream freezes, so readings keep landing. colour=10 only so the range
  // EMA settles inside the test; the flag under test does not touch cadence.
  await startCamera(page, '?clock=unguarded&colour=10');
  await setTarget(page, 'Chestnut');
  // Only a frame with a face exercises the D6 skin path; see freezeOnFace.
  const freezes = await freezeOnFace(page, FROZEN_SETTLE_MS);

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
        `skin-path bug could not be seen\n${report}`,
    ).toBeGreaterThan(0);
  }

  // Identity is vacuous if nothing was measured after the toggle. Four phases
  // of ~7s at 10Hz should land well over a hundred readings.
  expect(countAfter - countBefore, `readings stopped on the frozen frame\n${report}`).toBeGreaterThan(50);
  for (const name of MEASURED) {
    const { toggle, limit } = checkMetric(name, blocks);
    expect(toggle, `${name} moved with the display toggle\n${report}`).toBeLessThanOrEqual(limit);
  }
});
