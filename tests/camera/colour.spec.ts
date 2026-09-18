import { test } from '@playwright/test';
import type { Page } from '@playwright/test';

/**
 * Not an assertion suite. This prints the colour diagnostics for a fixture, and
 * is how the D8 grid sizing and the face-skin audit were measured before
 * anything was written against them. It also produced the numbers that closed
 * D7 out: the readings are here, the verdict built on them is not.
 *
 *   npx playwright test colour --project=thin-receding-grey
 *
 * Run it across every project to get the table in docs/SPEC.md section 4.2.
 */

const KEYS = [
  'fps',
  'delegate',
  'maskStorage',
  'hairPixels',
  'faceAreaPx',
  'faceHitRate',
  'hairBoxAreaPx',
  'sampleGrid',
  'hairSamples',
  'skinSamples',
  'slotsInFeature',
  'exclusionShift',
  'hairChroma',
  'hairL',
  'hairLightness',
  'colourCost',
  'coverage',
] as const;

const FEATURES = ['lips', 'leftEye', 'rightEye', 'leftBrow', 'rightBrow'] as const;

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

test('colour diagnostics', async ({ page }, testInfo) => {
  test.setTimeout(120_000);

  await page.goto('/?diag=1');
  await page.getByRole('button', { name: 'Turn on camera' }).click();
  await page.waitForSelector('[data-mirror-phase="running"]', { timeout: 60_000 });
  // 3s for the same reason as measure.spec.ts — Chrome loops the fake-capture
  // file and sampling across the loop point measures the restart. Colour needs
  // a little longer than the mask does anyway: at 3Hz, plus readback latency,
  // the first reading lands around 400ms in.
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
    `--- ${testInfo.project.name} ---`,
    ...KEYS.map((k) => `${k}: ${diag[k] ?? 'absent'}`),
    '--- face-skin audit (samples | OKLab distance from clean median) ---',
    ...FEATURES.map(
      (f) =>
        `${f}: ${diag[`skinFeature-${f}`] ?? 'absent'} | ${diag[`skinFeatureDistance-${f}`] ?? 'absent'}`,
    ),
    '--- phases (mean | worst ms) ---',
    ...phases,
  ];
  // eslint-disable-next-line no-console
  console.log(lines.join('\n'));
  await testInfo.attach('colour', { body: lines.join('\n') });
});
