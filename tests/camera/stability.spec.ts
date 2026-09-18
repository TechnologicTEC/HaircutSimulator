import { test } from '@playwright/test';
import type { Page } from '@playwright/test';

/**
 * Not an assertion suite. Prints the distribution of the colour measurement
 * over a full clip, so a D7 threshold can be compared against the spread of the
 * quantity it thresholds rather than against a point estimate.
 *
 *   npx playwright test stability
 *
 * The fixture table in ADR 0002 was single readings sampled 3s in. This is what
 * checks whether those were representative.
 */

/** Two loops of the longest fixture, so no part of any clip dominates. */
const SETTLE_MS = 14_000;

const ROWS = [
  'hair chroma',
  'hair lightness',
  'skin chroma',
  'skin lightness',
  'raw hair level',
  'raw skin level',
] as const;

async function readTable(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll('table.phases')).flatMap((table) => {
      const caption = table.querySelector('caption')?.textContent ?? '';
      if (!caption.includes('Distribution of every colour reading')) return [];
      return Array.from(table.querySelectorAll('tbody tr')).map((row) =>
        Array.from(row.querySelectorAll('th,td'))
          .map((cell) => cell.textContent?.trim() ?? '')
          .join(' | '),
      );
    }),
  );
}

test('colour measurement stability over a full clip', async ({ page }, testInfo) => {
  test.setTimeout(200_000);

  await page.goto('/?diag=1&colour=6');
  await page.getByRole('button', { name: 'Turn on camera' }).click();
  await page.waitForSelector('[data-mirror-phase="running"]', { timeout: 60_000 });
  await page.waitForTimeout(SETTLE_MS);

  const lines = [`--- ${testInfo.project.name} ---`, ...(await readTable(page))];
  lines.push(`rows: ${ROWS.length}`);

  // eslint-disable-next-line no-console
  console.log(lines.join('\n'));
  await testInfo.attach('stability', { body: lines.join('\n') });
});
