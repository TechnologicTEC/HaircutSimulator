import { test } from '@playwright/test';

/**
 * Not an assertion suite. Prints how the smoothed lightness window sits on the
 * hair, to tell a clamped region apart from a region that never had detail.
 *
 *   npx playwright test window --project=long-brown
 */
const KEYS = [
  'clampedFraction',
  'clampedSides',
  'sideSd',
  'recolourRange',
  'hairLightness',
  'hairSamples',
] as const;

test('lightness window fit', async ({ page }, testInfo) => {
  test.setTimeout(200_000);

  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on camera' }).click();
  await page.waitForSelector('[data-mirror-phase="running"]', { timeout: 60_000 });
  await page.getByRole('button', { name: 'Chestnut', exact: true }).click();
  await page.waitForTimeout(9000);

  const out: string[] = [`--- ${testInfo.project.name} ---`];
  for (const key of KEYS) {
    const el = await page.$(`[data-diag="${key}"]`);
    const text = el === null ? 'absent' : ((await el.textContent()) ?? '').trim();
    out.push(`${key}: ${text}`);
  }
  // eslint-disable-next-line no-console
  console.log(out.join('\n'));
  await testInfo.attach('window', { body: out.join('\n') });
});
