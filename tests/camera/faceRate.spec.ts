import { test } from '@playwright/test';
import type { Page } from '@playwright/test';

/**
 * Not an assertion suite. Sweeps landmarker rate against confidence threshold
 * and prints the face detection rate, to separate "the model cannot find the
 * face" from "we are calling it in a way that makes it fail".
 *
 *   npx playwright test faceRate --project=long-brown
 */

const RATES = ['30', '10'];
const THRESHOLDS = ['0.5', '0.3', '0.15'];

/**
 * 8 seconds, not 3.
 *
 * The hit rate is cumulative since start, and face visibility varies across a
 * clip — the head turns, hair falls across the face. Sampling 3s into a 6s clip
 * reports whichever half was sampled: the same configuration read 36% and 72%
 * on consecutive runs. 8s covers a full loop of the longest fixture, so every
 * part of the clip is in the average.
 */
const SETTLE_MS = 8000;

async function hitRate(page: Page, hz: string, thresh: string): Promise<string> {
  await page.goto(`/?diag=1&landmarks=${hz}&facethresh=${thresh}&colour=off`);
  await page.getByRole('button', { name: 'Turn on camera' }).click();
  await page.waitForSelector('[data-mirror-phase="running"]', { timeout: 60_000 });
  await page.waitForTimeout(SETTLE_MS);

  const value = await page.getAttribute('[data-diag="faceHitRate"]', 'data-value');
  return value ?? 'absent';
}

// @serial: it sweeps landmark cadence, and the achieved cadence depends on how
// busy the machine is, so contention would move the independent variable.
test('face detection rate by cadence and confidence', { tag: '@serial' }, async ({ page }, testInfo) => {
  test.setTimeout(300_000);

  const lines = [`--- ${testInfo.project.name} ---`];
  for (const hz of RATES) {
    for (const thresh of THRESHOLDS) {
      lines.push(`landmarks=${hz} facethresh=${thresh}: ${await hitRate(page, hz, thresh)}`);
    }
  }

  // eslint-disable-next-line no-console
  console.log(lines.join('\n'));
  await testInfo.attach('face-rate', { body: lines.join('\n') });
});
