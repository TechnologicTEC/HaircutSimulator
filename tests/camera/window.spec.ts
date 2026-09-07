import { test } from '@playwright/test';
import type { Page } from '@playwright/test';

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

const DIST_ROWS = [
  'clamped low',
  'clamped high',
  'clamped left',
  'clamped right',
  // The p5-p95 window measured either side of the D6 division, and the ratio.
  // D9's preset lightness envelopes are anchored on window width, the widths
  // that anchor them (SPEC section 4.6) were measured normalised, and an
  // envelope is absolute output lightness. This sizes that gap. Reported as a
  // distribution because the width moves with the hair and the skin reference
  // both, and a point estimate of it would be the section 4.6 error again.
  'raw window width',
  'norm window width',
  'window width ratio',
  // Each edge on its own: `normalised edge - raw edge`, which is how far the
  // window the shader divides by sits off the raw pixels it divides. SPEC
  // section 8 predicted the direction; this sizes it.
  'window offset low',
  'window offset high',
  // How far past the window edge the clamped samples sit. This sizes how much
  // room the D9 extension needs BELOW a preset's floor: output drop is depth in
  // window widths times the ramp's end slope. Note it is the MEAN depth of the
  // clamped set per reading, so the deepest individual pixels go deeper -- read
  // it as a lower bound on the requirement, not the requirement.
  'tail below depth',
  'tail below max depth',
  'tail below p95',
  'tail below p99',
  'tail below count',
  'tail above depth',
] as const;

async function readDistribution(page: Page): Promise<string[]> {
  return page.evaluate((wanted) => {
    const table = Array.from(document.querySelectorAll('table.phases')).find((candidate) =>
      (candidate.querySelector('caption')?.textContent ?? '').includes(
        'Distribution of every colour reading',
      ),
    );
    if (table === undefined) return ['distribution table absent'];
    return Array.from(table.querySelectorAll('tbody tr'))
      .map((row) =>
        Array.from(row.querySelectorAll('th,td'))
          .map((cell) => cell.textContent?.trim() ?? '')
          .join(' | '),
      )
      .filter((line) => wanted.some((name) => line.startsWith(name)));
  }, DIST_ROWS as readonly string[] as string[]);
}

test('lightness window fit', async ({ page }, testInfo) => {
  test.setTimeout(200_000);

  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on camera' }).click();
  await page.waitForSelector('[data-mirror-phase="running"]', { timeout: 60_000 });
  await page.getByRole('button', { name: 'Chestnut', exact: true }).click();
  await page.waitForTimeout(SETTLE_MS);

  const out: string[] = [
    `--- ${testInfo.project.name} ---`,
    'session distribution (label | mean | sd | min | max):',
    ...(await readDistribution(page)).map((line) => `  ${line}`),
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
