import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { actualBytes, clipExists, clipNamed, expectedBytes } from './clip';
import {
  WINDOW_ROWS,
  formatRows,
  readDistributionRows,
  readingCount,
} from '../distributionTable';

/**
 * The developer's own webcam, on demand.
 *
 * Run AFTER `npm run test:cam` passes on the standing six, never instead of it.
 * This is a check that the pipeline still behaves on the hardware in use; it is
 * not a gate, and nothing here is comparable to the six.
 *
 * WHAT IS ASSERTED IS ONLY WHAT HOLDS ON ANY CLIP. No coverage bounds, no colour
 * values, no wobble threshold, no absolute frame rate -- those are all either
 * subject-specific or the open question the static clip exists to inform. The
 * assertions here are invariants: the mask stays on the GPU, a reading is
 * eventually produced, nothing leaves the device, and there is one of each
 * pipeline object.
 *
 * Everything else is printed rather than asserted, because the point is to look
 * at it.
 */

/** Two loops of a 6s clip, matching the standing suite's settle for accumulated values. */
const SETTLE_MS = 14_000;

const currentClip = (testInfo: { project: { name: string } }) => clipNamed(testInfo.project.name);

async function diag(page: Page, name: string): Promise<string> {
  const el = await page.$(`[data-diag="${name}"]`);
  if (el === null) return 'absent';
  return ((await el.getAttribute('data-value')) ?? '').trim();
}

async function diagNumber(page: Page, name: string): Promise<number> {
  return Number(await diag(page, name));
}

test.beforeEach(({}, testInfo) => {
  const clip = currentClip(testInfo);
  test.skip(
    !clipExists(clip),
    `${clip.file} is not present. These clips are gitignored and local to one machine — ` +
      'see tests/fixtures/camera/fixtures.md for the shoot conditions and conversion command.',
  );
});

test('clip matches its recorded properties', ({}, testInfo) => {
  // Same guard as the standing suite: a re-cut or re-encoded clip invalidates
  // every result taken from it and would otherwise surface as a pipeline
  // regression. Byte count comes from this clip's own dimensions and its own
  // measured header length.
  const clip = currentClip(testInfo);
  const expected = expectedBytes(clip);
  const actual = actualBytes(clip);

  expect(
    actual,
    `${clip.file} is ${actual} bytes, expected ${expected} for ${clip.frames} frames at ` +
      `${clip.width}x${clip.height}. A whole-frame difference is a different trim; a small ` +
      'one is a different header, meaning different colour range or aspect metadata.',
  ).toBe(expected);
});

test('runs the pipeline and reports the setup', async ({ page }, testInfo) => {
  const clip = currentClip(testInfo);

  // The privacy boundary, enforced here as well as in the standing suite. No
  // frame, derived image or mask leaves the device in Mirror mode.
  const foreign: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.origin !== 'http://localhost:5173' && url.protocol !== 'data:') {
      foreign.push(request.url());
    }
  });

  await page.goto('/?diag=1');
  await page.getByRole('button', { name: 'Turn on camera' }).click();
  await page.waitForSelector('[data-mirror-phase="running"]', { timeout: 90_000 });

  // D7: the picker opens with nothing chosen, on any clip.
  expect(await diag(page, 'targetId'), 'picker should open unselected').toBe('');

  // Poll for a colour reading rather than sampling at an instant. A reading can
  // legitimately decline when hair samples fall under MIN_USABLE_SAMPLES (D8,
  // D10), so "a reading exists right now" is a flaky assertion by construction
  // — "a reading is produced" is not.
  await expect
    .poll(async () => Number(await diag(page, 'hairSamples')), {
      timeout: 30_000,
      message: 'no colour reading was produced within 30s',
    })
    .toBeGreaterThan(0);

  await page.waitForTimeout(SETTLE_MS);

  // The D1 regression guard. Reaching for the CPU copy cost 25.66ms of a 30.34ms
  // frame and is the entire reason the WebGL pipeline exists.
  expect(await diag(page, 'maskStorage'), 'mask must stay on the GPU').toContain('texture');

  // The mask arrives at input resolution, not the model's internal 256x256 —
  // checked against this clip's own dimensions rather than a hardcoded size.
  expect(await diag(page, 'maskSize'), 'mask should follow input resolution').toBe(
    `${clip.width}x${clip.height}`,
  );

  // Leak guard: two segmenters on one stream halves throughput and is invisible
  // in a profile.
  expect(await diagNumber(page, 'liveSegmenters')).toBe(1);
  expect(await diagNumber(page, 'liveRenderGraphs')).toBe(1);

  // The only frame-rate claim made here. 15fps is the hard-failure floor from
  // the camera-testing skill; the 24fps absolute gate is baseline-only and this
  // is not the baseline, so it is printed rather than asserted.
  const fps = await diagNumber(page, 'fps');
  expect(fps, `frame rate collapsed: ${fps.toFixed(1)}fps`).toBeGreaterThan(15);

  const before = [
    `--- ${clip.name} (${clip.covers}) ---`,
    'MASK VIEW',
    ...(await report(page)),
  ];

  // Apply a preset so the recolour path is exercised too. Chestnut is a midtone
  // and is deliberately not one of the presets under active revision.
  await page.getByRole('button', { name: 'Chestnut', exact: true }).click();
  await page.waitForTimeout(SETTLE_MS);

  const out = [...before, '', 'RECOLOUR (chestnut)', ...(await report(page))];

  expect(foreign, `Cross-origin requests from the camera path: ${foreign.join(', ')}`).toEqual([]);

  // eslint-disable-next-line no-console
  console.log(out.join('\n'));
  await testInfo.attach(`local-${clip.name}`, { body: out.join('\n') });
});

/**
 * Printed, not asserted. Everything worth looking at after a change lands.
 *
 * TWO GRADES OF NUMBER, LABELLED AS SUCH AND NOT MIXED. The first block is the
 * latest reading of each `data-diag`. The second is the session distribution
 * over every colour reading so far, with n beside it.
 *
 * The distinction is the point of this function. `clampedFraction`,
 * `clampedSides` and `sideSd` are latest-reading diagnostics of a SMOOTHED
 * window that lags the hair, so a single one of them measures where the lag sat
 * at one instant. This project has three recorded cases of a point estimate of a
 * lagged quantity driving a wrong conclusion -- ADR 0002's threshold table, the
 * 60%/85.6% the soft knee was designed against, and a face-detection rate read
 * through a window holding half a clip. Nothing is to be tuned against the first
 * block. It is here so the instant can be read against the mean; if the two sit
 * far apart, that is itself the finding.
 *
 * THE DISTRIBUTIONS DO NOT DEPEND ON THE PRESET AND ARE NOT RESET BY PICKING
 * ONE. `windowFit` runs on the smoothed render window, which is built from the
 * measurement whether or not a target is selected, and the `Distribution`
 * accumulators run for the whole session. So the recolour block below is the
 * same quantity over a SUPERSET of the mask-view block's readings, not a second
 * independent sample of it. Compare the two for drift over the session, never as
 * mask view against chestnut -- read n to see how much of the second block is
 * the first.
 */
async function report(page: Page): Promise<string[]> {
  const rows: [string, string][] = [];
  for (const name of [
    'cameraNegotiated',
    'maskSize',
    'delegate',
    'fps',
    'frameInterval',
    'iterationsPerFrame',
    'gpuInference',
    'gpuRender',
    'colourCost',
    'faceHitRate',
    'faceAreaPx',
    'coverage',
    'hairPixels',
    'wobblePx',
    'hairSamples',
    'sampleGrid',
    'hairChroma',
    'hairLightness',
    'hairLightnessRaw',
    'recolourRange',
    'recolourWidth',
    'clampedFraction',
    'clampedSides',
    'sideSd',
  ] as const) {
    rows.push([name, await diag(page, name)]);
  }

  const n = await readingCount(page);
  const dist = await readDistributionRows(page, WINDOW_ROWS);

  return [
    '  latest reading (lagged quantities -- do not tune against these):',
    ...rows.map(([name, value]) => `    ${name.padEnd(20)} ${value}`),
    '',
    `  session distribution over ${n} colour readings (label | mean ± sd | [min, max]):`,
    ...formatRows(dist).map((line) => `  ${line}`),
  ];
}
