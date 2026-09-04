import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { FIXTURES, actualBytes, expectedBytes, fixtureExists } from './fixtures';
import type { Fixture } from './fixtures';

/**
 * Mirror mode against the camera fixtures.
 *
 * There is one Playwright project per fixture, because the fake-capture flag is
 * set at browser launch (see playwright.config.ts). Each project runs this file
 * once and resolves which clip it is driving from its own project name, so the
 * suite is six tests per fixture rather than six copies of everything.
 *
 * What is deliberately NOT asserted, per the camera-testing skill:
 *
 *   - no absolute hex values. Colour is contaminated by the illuminant and
 *     would pass or fail depending on the room a clip was shot in. The baseline
 *     fixture is backlit, which makes that worse rather than better.
 *   - no frame-relative coverage. It varied 4x on one head from camera distance
 *     alone (SPEC section 4) and is meaningless as an assertion.
 *   - no exact pixel counts. They vary with hardware and encoding.
 *
 * What CANNOT yet be asserted — gaps, not choices:
 *
 *   - neutrality on the grey fixture (D7) and suggestion suppression (D11) need
 *     the colour module, which does not exist.
 *   - that feathering produced a non-binary mask (D3) is not observable from
 *     outside the shader without the readback the pipeline exists to avoid.
 *
 * So this suite guards plumbing and measured performance, not perceptual
 * output. The D1 texture assertion is the valuable one — it protects the whole
 * reason the shader pipeline exists. None of it should be mistaken for coverage
 * of what the product actually looks like.
 */

function currentFixture(): Fixture {
  const name = test.info().project.name;
  const found = FIXTURES.find((f) => f.name === name);
  if (found === undefined) throw new Error(`No fixture manifest entry for project "${name}".`);
  return found;
}

/** Raw diagnostic value, as published by the Diag cells in MirrorView. */
async function diag(page: Page, name: string): Promise<string> {
  const value = await page.getAttribute(`[data-diag="${name}"]`, 'data-value');
  if (value === null) throw new Error(`Diagnostic "${name}" not present in the DOM.`);
  return value;
}

async function diagNumber(page: Page, name: string): Promise<number> {
  const raw = await diag(page, name);
  const parsed = Number.parseFloat(raw);
  if (!Number.isFinite(parsed)) throw new Error(`Diagnostic "${name}" is not numeric: "${raw}"`);
  return parsed;
}

/** Start the mirror and wait until it is actually producing frames. */
async function runMirror(page: Page, settleMs = 3000): Promise<void> {
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on camera' }).click();
  await page.waitForSelector('[data-mirror-phase="running"]', { timeout: 60_000 });
  // The readouts are rolling windows, so reading them immediately would sample
  // a startup transient rather than steady state.
  await page.waitForTimeout(settleMs);
}

test.beforeEach(() => {
  const fixture = currentFixture();
  test.skip(
    !fixtureExists(fixture),
    `${fixture.file} is not present. Fixtures are gitignored — see tests/fixtures/camera/fixtures.md to rebuild the set.`,
  );
});

test('fixture matches its recorded properties', () => {
  // Guards the fixture itself. A clip that has been re-cut or re-encoded
  // invalidates every result taken from it, and would otherwise surface as a
  // confusing pipeline regression.
  const fixture = currentFixture();
  const expected = expectedBytes(fixture);
  const actual = actualBytes(fixture);

  expect(
    actual,
    `${fixture.file} is ${actual} bytes, expected ${expected} for ${fixture.frames} frames. ` +
      'A whole-frame difference is a different trim; a small one is a different header.',
  ).toBe(expected);
});

test('segments the fixture and keeps the mask on the GPU', async ({ page }) => {
  await runMirror(page);

  // The D1 regression guard. Reaching for the CPU copy cost 25.66ms of a
  // 30.34ms frame — 85% — and is the entire reason the WebGL pipeline exists.
  // If this ever reads "uint8" the pipeline has silently regressed to a
  // per-frame GPU->CPU sync. See docs/decisions/0001-mask-never-leaves-the-gpu.md.
  expect(await diag(page, 'maskStorage')).toContain('texture');

  // Mask resolution follows the input, not the model's internal 256x256.
  expect(await diag(page, 'maskSize')).toBe('640x480');

  // Exactly one of each. Two segmenters on one stream halves throughput and is
  // invisible in a profile — it just looks like everything got slower.
  expect(await diagNumber(page, 'liveSegmenters')).toBe(1);
  expect(await diagNumber(page, 'liveRenderGraphs')).toBe(1);
});

test('spends one inference per camera frame', async ({ page }) => {
  await runMirror(page);

  // The default clock segments once per distinct frame. A ratio above 1 means
  // inference is being spent re-segmenting frames already segmented, which is
  // what the unguarded diagnostic clock does deliberately and the shipping path
  // must not.
  const ratio = await diagNumber(page, 'iterationsPerFrame');
  expect(ratio).toBeGreaterThan(0.5);
  expect(ratio).toBeLessThan(1.25);
});

test('makes no cross-origin request while the camera is running', async ({ page }) => {
  // The privacy boundary, enforced rather than reviewed. No frame, derived
  // image or mask leaves the device in Mirror mode, and the only permitted
  // network access is the same-origin model and wasm.
  const foreign: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.origin !== 'http://localhost:5173' && url.protocol !== 'data:') {
      foreign.push(request.url());
    }
  });

  await runMirror(page);

  expect(foreign, `Cross-origin requests from the camera path: ${foreign.join(', ')}`).toEqual([]);
});

test('finds hair and reports face-normalised coverage', async ({ page }) => {
  await runMirror(page, 3000);

  // The mask-is-present assertion, which was not available before the GPU
  // reduction existed: the count is summed on the GPU and read back
  // asynchronously, so asking for it costs no stall.
  const hairPixels = await diagNumber(page, 'hairPixels');
  expect(hairPixels, 'no hair pixels found in the mask').toBeGreaterThan(0);

  const faceArea = await diagNumber(page, 'faceAreaPx');
  expect(faceArea, 'no face detected, so coverage has no denominator').toBeGreaterThan(0);

  // D2: hair area as a multiple of face area, never as a fraction of the frame.
  // The bound is deliberately broad. It catches a broken denominator or a
  // wrongly-scaled numerator, which is what it is for; it is not a claim about
  // how much hair any particular person has, and tightening it would need
  // fixtures with known ground truth.
  const coverage = await diagNumber(page, 'coverage');
  expect(coverage).toBeGreaterThan(0.02);
  expect(coverage).toBeLessThan(6);
});

test('computes absolute boundary wobble', async ({ page }) => {
  await runMirror(page, 3000);

  // D5: standard deviation of the hair pixel count in PIXELS, never a relative
  // CV — relative penalises small masks for being small, which is backwards for
  // exactly the sparse-hair users most at risk.
  //
  // No threshold is asserted, on purpose. As computed this conflates boundary
  // instability with the subject genuinely moving, and on these fixtures the
  // head moves: measured 2,000-2,600px against the ~480px SPEC section 4
  // recorded for a near-static subject. Gating on that number would be gating
  // on how much the person in the clip moved. Separating the two needs either a
  // static-subject fixture or normalising against landmark motion, and neither
  // exists yet.
  const wobble = await diagNumber(page, 'wobblePx');
  expect(Number.isFinite(wobble)).toBe(true);
  expect(wobble).toBeGreaterThanOrEqual(0);
});

test('holds the frame rate gate on the baseline fixture', async ({ page }) => {
  const fixture = currentFixture();
  test.skip(fixture.baseline !== true, 'The frame-rate gate is stated against the baseline clip.');

  await runMirror(page, 5000);

  const delegate = await diag(page, 'delegate');
  test.skip(
    delegate !== 'GPU',
    `Delegate fell back to ${delegate}. The frame-rate gate is meaningless under a software ` +
      'rasteriser — it would report a failure about the environment rather than the code.',
  );

  const fps = await diagNumber(page, 'fps');

  // Thresholds from the camera-testing skill, measured at 640x480.
  expect(fps, `${fps.toFixed(1)}fps is below the hard failure threshold`).toBeGreaterThan(15);
  expect(fps, `${fps.toFixed(1)}fps is below the 24fps gate`).toBeGreaterThanOrEqual(24);
});
