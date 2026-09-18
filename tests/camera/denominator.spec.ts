import { test } from '@playwright/test';

/**
 * Not an assertion suite. Compares the two candidate denominators — the
 * segmenter's face-skin class against the landmark face polygon — over a full
 * clip, per the steps in docs/SPEC.md section 8.
 *
 *   npx playwright test denominator
 *
 * The question is not whether they are equal. Class 3 covers a different region
 * from the oval, so a constant ratio is a pass and a drifting one is a fail.
 */
const KEYS = [
  'faceSkinPx',
  'faceAreaPx',
  'skinRatio',
  'denominatorCv',
  'skinOnlyCount',
  'faceHitRate',
  'coverage',
] as const;

/** Two loops of the longest clip, so no part of it dominates the distribution. */
const SETTLE_MS = 14_000;

test('face-skin area against the landmark polygon', async ({ page }, testInfo) => {
  test.setTimeout(200_000);

  await page.goto('/?diag=1&colour=6');
  await page.getByRole('button', { name: 'Turn on camera' }).click();
  await page.waitForSelector('[data-mirror-phase="running"]', { timeout: 60_000 });
  await page.waitForTimeout(SETTLE_MS);

  const out: string[] = [`--- ${testInfo.project.name} ---`];
  for (const key of KEYS) {
    const el = await page.$(`[data-diag="${key}"]`);
    const text = el === null ? 'absent' : ((await el.textContent()) ?? '').trim();
    out.push(`${key}: ${text}`);
  }
  // eslint-disable-next-line no-console
  console.log(out.join('\n'));
  await testInfo.attach('denominator', { body: out.join('\n') });
});
