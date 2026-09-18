import { test } from '@playwright/test';
import type { Page } from '@playwright/test';

/**
 * Does the chosen preset change what counts as hair?
 *
 * It must not. `stats.measure(graph.featheredMask, ...)` runs on the output of
 * render passes 1-2, and the recolour is pass 3 reading that same texture, so
 * the mask is strictly upstream of the target. This measures that rather than
 * asserting it, because the symptom being chased -- "the mask got jittery when
 * the dark presets landed" -- is exactly what a preset-dependent mask would look
 * like.
 *
 * ONE PAGE, FOUR PHASES, IN ORDER: mask view, a dark preset, a midtone preset,
 * mask view again. Same browser session and same GPU clock state throughout, so
 * trap 6 does not apply between phases. The trailing mask view is the control
 * for drift across the run: if phase 4 differs from phase 1, the run itself
 * moved and the phase comparison is worthless.
 *
 * Reports hair pixel count and D5 wobble as distributions per phase. wobblePx is
 * itself a rolling 30-sample sd, so a single reading of it is a point estimate
 * of a moving quantity -- trap 3 -- and it is sampled repeatedly here for the
 * same reason the clamp fractions are.
 *
 *   npx playwright test masktarget --project=thick-straight-dark
 */

const SETTLE_MS = 4_000;

/**
 * Quantities sampled per phase.
 *
 * `hairPixels`, `coverage`, `wobblePx` answer "did the mask change".
 * `colourCost` and `recolourWidth` answer the second question, which the first
 * cannot: the colour fit gained CPU work when the depth-percentile instrument
 * landed, and the smoothed window `recolourWidth` reports is what the shader
 * divides by for EVERY preset. If that moved, presets whose own stops never
 * changed still render differently -- which is the only way an instrument can
 * reach the picture.
 */
const SAMPLED = ['hairPixels', 'wobblePx', 'coverage', 'colourCost', 'recolourWidth'] as const;
const SAMPLE_MS = 6_000;
const SAMPLE_EVERY_MS = 150;

type Series = { readonly label: string } & Record<(typeof SAMPLED)[number], number[]>;

async function readNumber(page: Page, name: string): Promise<number | null> {
  const el = await page.$(`[data-diag="${name}"]`);
  if (el === null) return null;
  const raw = await el.getAttribute('data-value');
  if (raw === null) return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

async function sample(page: Page, label: string): Promise<Series> {
  const series = { label } as Series;
  for (const key of SAMPLED) (series as Record<string, number[]>)[key] = [];
  const until = Date.now() + SAMPLE_MS;
  while (Date.now() < until) {
    const values = await Promise.all(SAMPLED.map((key) => readNumber(page, key)));
    SAMPLED.forEach((key, i) => {
      const value = values[i];
      if (value !== null) series[key].push(value);
    });
    await page.waitForTimeout(SAMPLE_EVERY_MS);
  }
  return series;
}

function stat(values: readonly number[]): string {
  if (values.length === 0) return 'n=0';
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const sd = Math.sqrt(
    values.reduce((a, b) => a + (b - mean) * (b - mean), 0) / values.length,
  );
  const min = Math.min(...values);
  const max = Math.max(...values);
  const cv = mean === 0 ? 0 : sd / mean;
  // Four decimals: recolourWidth is ~0.4 and the question is whether it moved by
  // thousandths, which one decimal cannot show.
  const dp = Math.abs(mean) < 10 ? 4 : 1;
  return `mean ${mean.toFixed(dp)} sd ${sd.toFixed(dp)} cv ${(cv * 100).toFixed(2)}% [${min.toFixed(
    dp,
  )}, ${max.toFixed(dp)}] n=${values.length}`;
}

test('does the preset change what counts as hair', async ({ page }, testInfo) => {
  test.setTimeout(240_000);

  await page.goto('/?diag=1');
  await page.getByRole('button', { name: 'Turn on camera' }).click();
  await page.waitForSelector('[data-mirror-phase="running"]', { timeout: 60_000 });
  await page.waitForTimeout(SETTLE_MS);

  const phases: Series[] = [];

  phases.push(await sample(page, 'mask view (before)'));

  await page.getByRole('button', { name: 'Jet black', exact: true }).click();
  await page.waitForTimeout(SETTLE_MS);
  phases.push(await sample(page, 'jet (darkest preset)'));

  await page.getByRole('button', { name: 'Chestnut', exact: true }).click();
  await page.waitForTimeout(SETTLE_MS);
  phases.push(await sample(page, 'chestnut (midtone)'));

  // Platinum's own stops have not moved since the last judged state, so if it
  // renders differently the cause is upstream of the ramp.
  await page.getByRole('button', { name: 'Platinum', exact: true }).click();
  await page.waitForTimeout(SETTLE_MS);
  phases.push(await sample(page, 'platinum (unchanged stops)'));

  await page.getByRole('button', { name: 'Mask', exact: true }).click();
  await page.waitForTimeout(SETTLE_MS);
  phases.push(await sample(page, 'mask view (after, control)'));

  const out: string[] = [`--- ${testInfo.project.name} ---`];
  for (const key of SAMPLED) {
    out.push(`${key}:`);
    for (const phase of phases) out.push(`  ${phase.label.padEnd(26)} ${stat(phase[key])}`);
  }

  // eslint-disable-next-line no-console
  console.log(out.join('\n'));
  await testInfo.attach('masktarget', { body: out.join('\n') });
});
