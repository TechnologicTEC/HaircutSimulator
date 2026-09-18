import { test } from '@playwright/test';
import type { Page } from '@playwright/test';

/**
 * Not an assertion suite. A/B for where the D6 skin reference is gathered from:
 * inside the landmark face oval, or over the whole frame with class 3 as the
 * only selector.
 *
 *   npx playwright test skinregion
 *
 * The question is which produces a steadier reference, since ADR 0003 traces
 * D7's failure to the reference wandering. Reported as the sd of skin lightness
 * and skin chroma, and of the hair colour measured against it.
 */

/** Two loops of the longest clip. */
const SETTLE_MS = 14_000;

async function readRow(page: Page, label: string): Promise<string> {
  return page.evaluate((want) => {
    for (const table of Array.from(document.querySelectorAll('table.phases'))) {
      const caption = table.querySelector('caption')?.textContent ?? '';
      if (!caption.includes('Distribution of every colour reading')) continue;
      for (const row of Array.from(table.querySelectorAll('tbody tr'))) {
        const head = row.querySelector('th')?.textContent?.trim() ?? '';
        if (head !== want) continue;
        return Array.from(row.querySelectorAll('td'))
          .map((cell) => cell.textContent?.trim() ?? '')
          .join(' | ');
      }
    }
    return 'absent';
  }, label);
}

async function measure(page: Page, config: string): Promise<string[]> {
  const region = config;
  // facehold=0 so the landmark path is measured fresh. With the hold on, a
  // frozen polygon has no variance and the comparison is not fair.
  await page.goto(`/?diag=1&colour=6&facehold=0&${config}`);
  await page.getByRole('button', { name: 'Turn on camera' }).click();
  await page.waitForSelector('[data-mirror-phase="running"]', { timeout: 60_000 });
  await page.waitForTimeout(SETTLE_MS);

  const samples = await page.getAttribute('[data-diag="skinSamples"]', 'data-value');
  return [
    `  [${region}] raw hair:       ${await readRow(page, 'raw hair level')}`,
    `  [${region}] NORM hair L:    ${await readRow(page, 'hair lightness')}`,
    `  [${region}] skin lightness: ${await readRow(page, 'skin lightness')}`,
    `  [${region}] skin chroma:    ${await readRow(page, 'skin chroma')}`,
    `  [${region}] hair lightness: ${await readRow(page, 'hair lightness')}`,
    `  [${region}] hair chroma:    ${await readRow(page, 'hair chroma')}`,
    `  [${region}] clean skin samples: ${samples ?? 'absent'}`,
  ];
}

test('skin reference stability by gather region', async ({ page }, testInfo) => {
  test.setTimeout(300_000);

  const lines = [`--- ${testInfo.project.name} ---`];
  for (const region of ['skinregion=oval', 'skinregion=oval&skinsmooth=0.15', 'skinregion=bbox&skinsmooth=0.15']) {
    lines.push(...(await measure(page, region)));
  }

  // eslint-disable-next-line no-console
  console.log(lines.join('\n'));
  await testInfo.attach('skinregion', { body: lines.join('\n') });
});
