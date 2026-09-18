import { test } from '@playwright/test';
import type { Page } from '@playwright/test';

/**
 * Not an assertion suite. This prints the diagnostics for a fixture so the cost
 * of a change can be read off, and is how the landmarker's added cost was
 * measured before any threshold was written against it.
 *
 *   npx playwright test measure --project=thick-straight-dark
 *   npx playwright test measure --project=thick-straight-dark -- --landmarks=10
 */

const KEYS = [
  'cameraNegotiated',
  'fps',
  'frameInterval',
  'delegate',
  'maskStorage',
  'landmarkHz',
  'faceAreaPx',
  'faceHitRate',
  'landmarkCost',
  'hairPixels',
  'coverage',
  'wobblePx',
  'gpuInference',
  'gpuRender',
  'framesInFlight',
  'gpuLatency',
] as const;

async function readAll(page: Page): Promise<Record<string, string>> {
  return page.evaluate(() => {
    const out: Record<string, string> = {};
    for (const el of document.querySelectorAll('[data-diag]')) {
      const key = el.getAttribute('data-diag');
      if (key !== null) out[key] = el.getAttribute('data-value') ?? '';
    }
    return out;
  });
}

for (const hz of ['30', '15', '10', '5', 'off']) {
  // @serial: this is the per-phase timing table. Under a shared GPU it would
  // measure the contention rather than the pipeline.
  test(`diagnostics at landmarks=${hz}`, { tag: '@serial' }, async ({ page }, testInfo) => {
    test.setTimeout(120_000);

    await page.goto(`/?diag=1&landmarks=${hz}`);
    await page.getByRole('button', { name: 'Turn on camera' }).click();
    await page.waitForSelector('[data-mirror-phase="running"]', { timeout: 60_000 });
    // Well inside the shortest clip. Chrome loops a fake-capture file, and the
    // loop point is a discontinuity: sampling across it moved measured wobble
    // from 800px to 4,400px on the same fixture, which is the clip restarting
    // rather than the mask moving.
    await page.waitForTimeout(3000);

    const diag = await readAll(page);
    const phases = await page.evaluate(() =>
      Array.from(document.querySelectorAll('.phases tbody tr')).map((row) =>
        Array.from(row.querySelectorAll('th,td'))
          .map((cell) => cell.textContent?.trim() ?? '')
          .join(' | '),
      ),
    );

    const lines = [
      `--- ${testInfo.project.name} @ landmarks=${hz} ---`,
      ...KEYS.map((k) => `${k}: ${diag[k] ?? 'absent'}`),
      '--- phases (mean | worst ms) ---',
      ...phases,
    ];
    // eslint-disable-next-line no-console
    console.log(lines.join('\n'));
    await testInfo.attach(`diagnostics-${hz}`, { body: lines.join('\n') });
  });
}
