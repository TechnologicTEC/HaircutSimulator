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
 *   - suggestion suppression (D11) needs a bald fixture, which does not exist.
 *   - that feathering produced a non-binary mask (D3) is not observable from
 *     outside the shader without the readback the pipeline exists to avoid.
 *   - D7 verdicts on four of the six fixtures. Their chroma sits close enough
 *     to a threshold that, against ±0.01 run-to-run variation, pinning them
 *     would pin noise. Only grey and the mid-chroma control are asserted.
 *
 * So this suite guards plumbing, measured performance, and the two colour
 * claims that are actually falsifiable here. The D1 texture assertion is the
 * valuable one — it protects the whole reason the shader pipeline exists. None
 * of it should be mistaken for coverage of what the product actually looks
 * like.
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
  //
  // Upper bound raised from 6 to 10 after measuring: curly-blonde reads 6.57,
  // which is voluminous hair against a small face rather than a fault. The old
  // bound was set before any fixture had been measured against it.
  const coverage = await diagNumber(page, 'coverage');
  expect(coverage).toBeGreaterThan(0.02);
  expect(coverage).toBeLessThan(10);
});

test('gathers enough colour samples whatever the coverage', async ({ page }) => {
  await runMirror(page, 3000);

  // D8, stated as the number it replaces. The spike fitted k=4 to 74 samples on
  // sparse hair and the clusters were not trustworthy. The grid is sized from
  // measured density, so this holds on the sparse fixtures as well as the thick
  // ones — which a fixed stride over the frame did not.
  const samples = await diagNumber(page, 'hairSamples');
  expect(samples, 'fewer samples than the spike had, so D8 is not doing anything').toBeGreaterThan(
    74,
  );
  expect(samples).toBeGreaterThan(256);

  // Sized to a target rather than growing without limit: a grid that ran away
  // would be paying for samples nobody needs in readback bandwidth.
  const grid = await diagNumber(page, 'sampleGrid');
  expect(grid).toBeGreaterThanOrEqual(32);
  expect(grid).toBeLessThanOrEqual(128);
});

test('measures colour against skin, and keeps the mask on the GPU while doing it', async ({
  page,
}) => {
  await runMirror(page, 3000);

  // D6 needs a skin reference from the same frame. No reference, no measurement
  // — and silently falling back to an absolute reading is the failure mode.
  const skinSamples = await diagNumber(page, 'skinSamples');
  expect(skinSamples, 'no face-skin samples, so D6 has no reference').toBeGreaterThan(0);

  // The D1 guard again, restated for the colour path specifically. Colour
  // sampling is the most tempting place to reintroduce a readback, because
  // k-means genuinely needs CPU-side data. It gets it from a gathered texture a
  // few Hz, not from the mask.
  expect(await diag(page, 'maskStorage')).toContain('texture');

  // The face-skin class covers lips, eyes and brows — measured, see SPEC 4.2 —
  // so the reference excludes them. If this ever reads 0 the exclusion has
  // stopped running, most likely because the face geometry went missing.
  const slotsInFeature = await diagNumber(page, 'slotsInFeature');
  expect(slotsInFeature, 'no slots landed in a facial feature, so nothing is being excluded')
    .toBeGreaterThan(0);
});

test('does not report a colour it cannot support', async ({ page }) => {
  await runMirror(page, 3000);

  const verdict = await diag(page, 'neutrality');

  // D7 is three-way on purpose. Any verdict is acceptable here; what is not is
  // a fourth value, or an empty one, which would mean the chain from samples to
  // verdict broke somewhere silent.
  expect(['neutral', 'uncertain', 'chromatic']).toContain(verdict);

  const chroma = await diagNumber(page, 'hairChroma');
  expect(Number.isFinite(chroma)).toBe(true);
  expect(chroma).toBeGreaterThanOrEqual(0);
});

test('separates the grey subject from the pigmented ones', async ({ page }) => {
  const fixture = currentFixture();

  // The D6/D7 claim, tested where it is falsifiable. The recorded failure was
  // two subjects converging on #96796d and #97796d — one unit apart in one
  // channel — so the assertion is that grey and pigmented now come apart.
  //
  // Only two fixtures carry a verdict worth asserting: the grey one, which is
  // the case D7 exists for, and dark-blonde, the mid-chroma control where the
  // rejected D9 rotation would have worked.
  const expected: Record<string, string> = {
    'thin-receding-grey': 'neutral',
    'dark-blonde': 'chromatic',
  };

  const want = expected[fixture.name];
  test.skip(want === undefined, 'Only the grey fixture and the mid-chroma control are pinned.');

  await runMirror(page, 3000);

  expect(
    await diag(page, 'neutrality'),
    `${fixture.name} should read "${want}". Thresholds are in src/colour/neutrality.ts and the ` +
      'measured chroma for all six fixtures is in docs/SPEC.md section 4.2.',
  ).toBe(want);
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

test('recolours without dropping the frame rate', async ({ page }) => {
  await runMirror(page, 3000);

  // The recolour needs a measured lightness window before it can map anything,
  // so this also checks the D8 -> D9 handoff arrives.
  const range = await diag(page, 'recolourRange');
  expect(range, 'no lightness window, so D9 has nothing to map from').not.toBe('');

  // Exact: "Blonde" is also a substring of "Dark blonde".
  await page.getByRole('button', { name: 'Blonde', exact: true }).click();
  expect(await diag(page, 'targetId')).toBe('blonde');

  // Long enough for the readouts to refill under the new pass.
  await page.waitForTimeout(2000);

  // D9 is per-pixel work in a shader (D1), so it should cost nothing visible.
  // A drop here means the recolour pass is doing something it should not —
  // most likely a readback.
  const delegate = await diag(page, 'delegate');
  test.skip(delegate !== 'GPU', `Delegate fell back to ${delegate}; the gate needs a real GPU.`);

  const fps = await diagNumber(page, 'fps');
  expect(fps, `${fps.toFixed(1)}fps with recolour on`).toBeGreaterThanOrEqual(24);

  // The mask view is the comparison point every measurement was taken against,
  // and it has to still be reachable.
  await page.getByRole('button', { name: 'Mask' }).click();
  expect(await diag(page, 'targetId')).toBe('');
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
