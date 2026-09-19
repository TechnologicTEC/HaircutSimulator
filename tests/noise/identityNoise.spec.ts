import { test } from '@playwright/test';
import { FIXTURES, fixtureExists } from '../camera/fixtures';
import {
  MARKER,
  freezeOnFace,
  installCameraOverlay,
  setTarget,
  setView,
  startCamera,
  FROZEN_SETTLE_MS,
} from '../camera/displayHarness';
import { MEASURED, SAMPLES, checkMetric, compare, moments, sample } from '../camera/identityStats';
import type { Block, Blocks } from '../camera/identityStats';

/**
 * The D12 identity statistic with NOTHING planted, repeated enough to see its
 * tail. REPORT-ONLY.
 *
 *   npm run test:cam:noise
 *
 * `displayIdentity.spec.ts` asserted `toggle <= max(4 SE, 3 x control, 1e-6)`
 * once per fixture. It flaked on noise (2.29e-5 against 2.10e-5), and its SE is
 * not a noise measure when an effect is present (docs/PROGRESS.md). So this
 * takes the same statistic many times per fixture, on several frozen frames,
 * and the absolute limits in identityStats.ts LIMITS were set from it
 * (2026-09-19). Run it serially, as they were sized: displayIdentity is @serial.
 * Since then `toggle` below is the settled statistic, first sample after each
 * toggle dropped, which is what the check asserts.
 *
 * Each page freezes once on a face and runs CYCLES of the identity sequence
 * (a1, a2 mirrored; b unmirrored; c mirrored). Frozen frames differ in how much
 * they jitter, so several pages per fixture matter more than many cycles on one.
 *
 * Per cycle it also reports the statistic with the first sample after each
 * toggle dropped ("settled"), and how far that first sample sits from the rest
 * of its block: the first reading after a toggle can still describe the frame
 * before it.
 *
 * Output: one `[identity-noise]` JSON line per cycle, for offline summary.
 */

const PAGES = Number(process.env.NOISE_PAGES ?? 4);
const CYCLES = Number(process.env.NOISE_CYCLES ?? 4);

const skipFirst = (block: Block): Block => ({ readings: block.readings.slice(1), face: block.face });

for (let pageIndex = 1; pageIndex <= PAGES; pageIndex++) {
  test(`identity statistic, unplanted, frozen frame ${pageIndex}`, async ({ page }, testInfo) => {
    const fixture = FIXTURES.find((candidate) => candidate.name === testInfo.project.name);
    test.skip(fixture === undefined || !fixtureExists(fixture), 'fixture footage is not present');
    test.setTimeout(60_000 + 90_000 + FROZEN_SETTLE_MS + CYCLES * 45_000);

    await installCameraOverlay(page, { marker: MARKER });
    await startCamera(page, '?clock=unguarded&colour=10');
    await setTarget(page, 'Chestnut');
    const freezes = await freezeOnFace(page, FROZEN_SETTLE_MS);

    const lines: string[] = [];
    let faceless = 0;
    for (let cycle = 1; cycle <= CYCLES; cycle++) {
      const a1 = await sample(page);
      const a2 = await sample(page);
      await setView(page, false);
      const b = await sample(page);
      await setView(page, true);
      const c = await sample(page);
      const blocks: Blocks = { a1, a2, b, c };

      const metrics: Record<string, unknown> = {};
      for (const name of MEASURED) {
        const check = checkMetric(name, blocks);
        const settled = compare(name, [a2.readings, skipFirst(c).readings], [skipFirst(b).readings]);
        const firstB = b.readings[0][name] - moments(name, skipFirst(b).readings).mean;
        const firstC = c.readings[0][name] - moments(name, skipFirst(c).readings).mean;
        metrics[name] = { ...check, settled: settled.diff, settledSe: settled.se, firstB, firstC };
      }
      const face = [a1, a2, b, c].map((block) => block.face);
      if (face.some((count) => count < SAMPLES)) faceless += 1;
      const record = { fixture: testInfo.project.name, page: pageIndex, cycle, freezes, face, metrics };
      const line = `[identity-noise] ${JSON.stringify(record)}`;
      lines.push(line);
      // eslint-disable-next-line no-console
      console.log(line);
    }
    await testInfo.attach('identity-noise', { body: lines.join('\n') });
    // eslint-disable-next-line no-console
    console.log(
      `[identity-noise] ${testInfo.project.name} frame ${pageIndex}: froze after ${freezes} freeze(s), ` +
        `${faceless} of ${CYCLES} cycle(s) had a sample without a face`,
    );
  });
}
