import { test } from '@playwright/test';
import type { Page } from '@playwright/test';

/**
 * Not an assertion suite. Prints the measured colour with no target applied and
 * then with strong targets applied, so the size of any movement can be read off
 * rather than inferred from a pass/fail.
 *
 *   npx playwright test feedback --project=thick-straight-dark
 */

async function read(page: Page): Promise<string> {
  const chroma = await page.getAttribute('[data-diag="hairChroma"]', 'data-value');
  const lightness = await page.getAttribute('[data-diag="hairL"]', 'data-value');
  const verdict = await page.getAttribute('[data-diag="neutrality"]', 'data-value');
  const range = await page.getAttribute('[data-diag="recolourRange"]', 'data-value');
  return `chroma ${Number(chroma).toFixed(4)}  L ${Number(lightness).toFixed(4)}  ${verdict}  rangeLow ${Number(range).toFixed(4)}`;
}

test('measured colour with and without a target applied', async ({ page }, testInfo) => {
  test.setTimeout(200_000);

  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on camera' }).click();
  await page.waitForSelector('[data-mirror-phase="running"]', { timeout: 60_000 });
  await page.waitForTimeout(3000);

  const lines = [`--- ${testInfo.project.name} ---`, `mask (no target): ${await read(page)}`];

  for (const name of ['Auburn', 'Platinum', 'Jet black']) {
    await page.getByRole('button', { name, exact: true }).click();
    await page.waitForTimeout(2500);
    lines.push(`${name}: ${await read(page)}`);
  }

  await page.getByRole('button', { name: 'Mask' }).click();
  await page.waitForTimeout(2500);
  lines.push(`back to mask: ${await read(page)}`);

  // eslint-disable-next-line no-console
  console.log(lines.join('\n'));
  await testInfo.attach('feedback', { body: lines.join('\n') });
});
