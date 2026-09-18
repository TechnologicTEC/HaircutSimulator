import { test } from '@playwright/test';
import {
  WINDOW_ROWS,
  formatRows,
  readDistributionRows,
  readingCount,
} from '../distributionTable';

/**
 * Not an assertion suite. Prints how the smoothed lightness window sits on the
 * hair, to tell a clamped region apart from a region that never had detail.
 *
 *   npx playwright test window --project=long-brown
 *
 * Prints the session DISTRIBUTION of the clamped fraction and the latest single
 * reading, side by side and deliberately.
 *
 * The 60% / 85.6% that the soft knee was designed against were single readings
 * taken 9s in. The window is smoothed and lags the hair, so the clamped fraction
 * moves; a point estimate of it measures the lag at one instant. That is the
 * same instrument error as ADR 0002's threshold table, and the camera-testing
 * skill records it as a trap that has already fired. Reading the two together is
 * how it stays caught: if the point estimate sits far from the mean, nothing
 * should be tuned against the point estimate.
 */

/** Two loops of the longest fixture, matching stability.spec.ts. */
const SETTLE_MS = 14_000;

/** The latest-reading diagnostics, kept for the comparison. */
const POINT_KEYS = [
  'clampedFraction',
  'clampedSides',
  'sideSd',
  'recolourRange',
  'hairLightness',
  'hairSamples',
] as const;

test('lightness window fit', async ({ page }, testInfo) => {
  test.setTimeout(200_000);

  await page.goto('/?diag=1');
  await page.getByRole('button', { name: 'Turn on camera' }).click();
  await page.waitForSelector('[data-mirror-phase="running"]', { timeout: 60_000 });
  await page.getByRole('button', { name: 'Chestnut', exact: true }).click();
  await page.waitForTimeout(SETTLE_MS);

  const n = await readingCount(page);
  const out: string[] = [
    `--- ${testInfo.project.name} ---`,
    `session distribution over ${n} colour readings (label | mean ± sd | [min, max]):`,
    ...formatRows(await readDistributionRows(page, WINDOW_ROWS)),
    'latest single reading:',
  ];
  for (const key of POINT_KEYS) {
    const el = await page.$(`[data-diag="${key}"]`);
    const text = el === null ? 'absent' : ((await el.textContent()) ?? '').trim();
    out.push(`  ${key}: ${text}`);
  }

  // eslint-disable-next-line no-console
  console.log(out.join('\n'));
  await testInfo.attach('window', { body: out.join('\n') });
});
