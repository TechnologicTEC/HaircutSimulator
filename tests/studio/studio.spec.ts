import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

/**
 * The Studio UI end to end, against the MOCK Space (tests/studio/serve.mjs).
 *
 * What these pin down is the gpu-budget skill's rules as behaviour, in the
 * set flow (capture front, left, right; then one press per angle): capture,
 * retake and keep send nothing; one Generate press is one GPU call; the same photo and
 * style is never generated twice; `identity` once per session; `quota_check`
 * only after a generation; a refusal is never retried on its own; every request
 * reaches the Space with the token and without the browser's headers.
 */

const MOCK = 'http://127.0.0.1:5196';

interface MockState {
  calls: { identity: number; upload: number; generate: number; quota_check: number; file: number };
  badHeaders: number;
  lastUploadBytes: number;
  generated: { prompt: string; seed: number }[];
}

async function resetMock(
  request: APIRequestContext,
  generate: string = 'ok',
  delayMs = 300,
): Promise<void> {
  await request.post(`${MOCK}/__mock/reset`, { data: { generate, delayMs } });
}

async function mockState(request: APIRequestContext): Promise<MockState> {
  return (await (await request.get(`${MOCK}/__mock/state`)).json()) as MockState;
}

async function openStudio(page: Page, query = ''): Promise<void> {
  await page.goto(`/${query}`);
  await page.getByRole('tab', { name: 'Studio' }).click();
  await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled({
    timeout: 30_000,
  });
}

/** The shutter, then the review of what it took. */
async function capture(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Capture', exact: true }).click();
  await expect(page.locator('main.studio')).toHaveAttribute('data-studio-phase', 'review');
}

/** Front kept, then "Done capturing": the normal way to try a style. */
async function frontOnlySet(page: Page): Promise<void> {
  await capture(page);
  await page.getByRole('button', { name: 'Keep', exact: true }).click();
  await page.getByRole('button', { name: 'Done capturing (1 of 3)' }).click();
  await expect(page.locator('main.studio')).toHaveAttribute('data-studio-phase', 'generate');
}

test.skip(!existsSync(resolve('tests/fixtures/camera/dark-blonde.y4m')), 'dark-blonde.y4m is local only and absent here');

test('Mirror releases the camera before Studio opens it, and restarts on return', async ({ page }) => {
  // Record, at every getUserMedia call, how many tracks from earlier calls were still live.
  await page.addInitScript(() => {
    const w = window as unknown as { __gum: { liveBefore: number }[]; __streams: MediaStream[] };
    w.__gum = [];
    w.__streams = [];
    const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      const liveBefore = w.__streams
        .flatMap((s) => s.getTracks())
        .filter((t) => t.readyState === 'live').length;
      w.__gum.push({ liveBefore });
      const stream = await original(constraints);
      w.__streams.push(stream);
      return stream;
    };
  });

  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on camera' }).click();
  const mirror = page.locator('main.mirror');
  await expect(mirror).toHaveAttribute('data-mirror-phase', 'running', { timeout: 60_000 });
  const mirrorCalls = await page.evaluate(() => (window as unknown as { __gum: unknown[] }).__gum.length);

  await page.getByRole('tab', { name: 'Studio' }).click();
  await expect(page.getByRole('button', { name: 'Capture', exact: true })).toBeEnabled({
    timeout: 30_000,
  });
  const atStudio = await page.evaluate(
    (n) => (window as unknown as { __gum: { liveBefore: number }[] }).__gum[n],
    mirrorCalls,
  );
  expect(atStudio?.liveBefore, 'Mirror tracks still live when Studio asked for the camera').toBe(0);

  const studioCalls = await page.evaluate(() => (window as unknown as { __gum: unknown[] }).__gum.length);
  await page.getByRole('tab', { name: 'Mirror' }).click();
  // No button press: coming back restarts Mirror.
  await expect(page.locator('main.mirror')).toHaveAttribute('data-mirror-phase', 'running', {
    timeout: 60_000,
  });
  const gum = await page.evaluate(
    () => (window as unknown as { __gum: { liveBefore: number }[] }).__gum,
  );
  const back = gum.slice(studioCalls).find((c) => c !== undefined);
  expect(back?.liveBefore, 'Studio tracks still live when Mirror asked for the camera').toBe(0);
});

test('the preview shows yaw on a real face; capture, retake and keep send nothing', async ({
  page,
  request,
}) => {
  await resetMock(request);
  await openStudio(page);

  // The guidance is a 10 Hz hint on a moving clip: read it as a distribution
  // over two seconds, not one sample (the face is found on 86% of this clip's
  // landmarker calls, SPEC §4.5).
  const yaw = page.locator('[data-yaw]');
  await expect(yaw).not.toHaveAttribute('data-yaw', '', { timeout: 15_000 });
  const samples: (number | null)[] = [];
  for (let i = 0; i < 20; i++) {
    const v = await yaw.getAttribute('data-yaw');
    samples.push(v === null || v === '' ? null : Number(v));
    await page.waitForTimeout(100);
  }
  const found = samples.filter((v): v is number => v !== null).sort((a, b) => a - b);
  console.log(
    `[studio] yaw on dark-blonde, 20 samples over 2 s: face in ${found.length}/20, ` +
      `min ${found[0]?.toFixed(1)} median ${found[Math.floor(found.length / 2)]?.toFixed(1)} ` +
      `max ${found.at(-1)?.toFixed(1)}`,
  );
  expect(found.length, 'no yaw in two seconds of a face').toBeGreaterThan(0);

  await capture(page);
  const captured = page.getByAltText('Captured photo, unmirrored');
  expect(
    await captured.evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight]),
  ).toEqual([1024, 1024]);

  await page.getByRole('button', { name: 'Retake', exact: true }).click();
  await expect(page.locator('main.studio')).toHaveAttribute('data-studio-phase', 'live');
  await capture(page);
  await page.getByRole('button', { name: 'Keep', exact: true }).click();
  // Keep moves on to the next angle, still capturing.
  await expect(page.locator('[data-slot="front"]')).toHaveAttribute('data-filled', 'true');
  await expect(page.locator('[data-slot="left"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('main.studio')).toHaveAttribute('data-studio-phase', 'live');

  const state = await mockState(request);
  expect(state.calls).toEqual({ identity: 0, upload: 0, generate: 0, quota_check: 0, file: 0 });
});

test('front only: one Generate press is one generation; a repeat is served from memory', async ({
  page,
  request,
}) => {
  await resetMock(request);
  await openStudio(page);
  await frontOnlySet(page);
  await page.getByRole('radio', { name: 'Crop fade' }).click();

  // Angles not captured offer a capture, not a Generate.
  await expect(page.getByRole('button', { name: 'Generate Left ¾' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Capture Left ¾' })).toBeVisible();

  await page.getByRole('button', { name: 'Generate Front' }).click();
  const set = page.locator('.studio__set');
  const result = set.getByAltText('Crop fade result, Front');
  await expect(result).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('[data-quota-left]')).toBeVisible({ timeout: 10_000 });

  let state = await mockState(request);
  expect(state.calls).toEqual({ identity: 1, upload: 1, generate: 1, quota_check: 1, file: 1 });
  expect(state.badHeaders, 'a request reached the Space unsigned or with browser headers').toBe(0);

  // The mock echoes the upload, so the result is the exact bytes that were sent.
  const resultBytes = await result.evaluate(
    async (img: HTMLImageElement) => (await (await fetch(img.src)).blob()).size,
  );
  expect(resultBytes).toBe(state.lastUploadBytes);
  const download = set.getByRole('link', { name: 'Download' });
  await expect(download).toHaveAttribute('download', 'studio-front-cropfade-seed0.png');
  await expect(download).toHaveAttribute('href', /^blob:/);
  await expect(page.locator('[data-quota-left]')).toHaveAttribute('data-quota-left', '243');

  // Same photo, same style: already generated, nothing sent.
  await page.getByRole('radio', { name: 'Long curtains' }).click();
  await page.getByRole('radio', { name: 'Crop fade' }).click();
  await expect(result).toBeVisible();
  await expect(page.getByRole('button', { name: 'Generate Front' })).toHaveCount(0);
  expect((await mockState(request)).calls.generate).toBe(1);

  // Another style on the same photo: one more generation, identity not asked again.
  await page.getByRole('radio', { name: 'Long curtains' }).click();
  await page.getByRole('button', { name: 'Generate Front' }).click();
  await expect(set.getByAltText('Long curtains result, Front')).toBeVisible({ timeout: 15_000 });
  await expect.poll(async () => (await mockState(request)).calls.quota_check).toBe(2);
  state = await mockState(request);
  expect(state.calls).toEqual({ identity: 1, upload: 2, generate: 2, quota_check: 2, file: 2 });
  expect(state.badHeaders).toBe(0);

  await expect(page.locator('.studio__results [data-result]')).toHaveCount(2);
});

test('a full set: guided front, left, right, then one press per angle, shown together', async ({
  page,
  request,
}) => {
  await resetMock(request);
  await openStudio(page);

  // Capture walks the three angles in order; keeping the last goes to generating.
  for (const angle of ['front', 'left', 'right'] as const) {
    await expect(page.locator(`[data-slot="${angle}"]`)).toHaveAttribute('aria-pressed', 'true');
    await capture(page);
    await page.getByRole('button', { name: 'Keep', exact: true }).click();
  }
  await expect(page.locator('main.studio')).toHaveAttribute('data-studio-phase', 'generate');
  expect((await mockState(request)).calls.upload).toBe(0);

  await page.getByRole('radio', { name: 'Crop fade' }).click();
  await expect(page.locator('.studio__setstage')).toContainText('3 to go: about 9–30 s');
  const set = page.locator('.studio__set');
  for (const label of ['Front', 'Left ¾', 'Right ¾']) {
    await page.getByRole('button', { name: `Generate ${label}` }).click();
    await expect(set.getByAltText(`Crop fade result, ${label}`)).toBeVisible({ timeout: 15_000 });
  }
  await expect.poll(async () => (await mockState(request)).calls.quota_check).toBe(3);
  let state = await mockState(request);
  expect(state.calls).toEqual({ identity: 1, upload: 3, generate: 3, quota_check: 3, file: 3 });
  await expect(page.locator('.studio__setstage')).toContainText('nothing is sent');

  // Retaking one angle clears only that angle's result.
  await page.getByRole('button', { name: 'Retake Left ¾' }).click();
  await expect(page.locator('[data-slot="left"]')).toHaveAttribute('aria-pressed', 'true');
  await capture(page);
  await page.getByRole('button', { name: 'Keep', exact: true }).click();
  await expect(page.locator('main.studio')).toHaveAttribute('data-studio-phase', 'generate');
  await page.getByRole('radio', { name: 'Crop fade' }).click();
  await expect(set.getByAltText('Crop fade result, Front')).toBeVisible();
  await expect(set.getByAltText('Crop fade result, Right ¾')).toBeVisible();
  await expect(set.getByAltText('Crop fade result, Left ¾')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Generate Left ¾' })).toBeEnabled();
  state = await mockState(request);
  expect(state.calls.generate).toBe(3);
  expect(state.badHeaders).toBe(0);
});

test('each style sends its own seed: the quiff 4, crop fade 0', async ({ page, request }) => {
  await resetMock(request);
  await openStudio(page);
  await frontOnlySet(page);
  const set = page.locator('.studio__set');

  await page.getByRole('radio', { name: 'Textured quiff' }).click();
  await expect(page.locator('.studio__setstage')).toContainText('Seed 4');
  await page.getByRole('button', { name: 'Generate Front' }).click();
  await expect(set.getByAltText('Textured quiff result, Front')).toBeVisible({ timeout: 15_000 });
  await expect(set.getByRole('link', { name: 'Download' })).toHaveAttribute(
    'download',
    'studio-front-quiff-seed4.png',
  );

  await page.getByRole('radio', { name: 'Crop fade' }).click();
  await page.getByRole('button', { name: 'Generate Front' }).click();
  await expect(set.getByAltText('Crop fade result, Front')).toBeVisible({ timeout: 15_000 });

  const { generated } = await mockState(request);
  expect(generated.map((g) => g.seed)).toEqual([4, 0]);
  expect(generated[0]?.prompt).toMatch(/^Give him a textured quiff: short tapered sides, and the hair on top swept up/);
  expect(generated[1]?.prompt).toMatch(/^Give him a short textured French crop/);
});

const FAILURES = [
  {
    mode: 'quota',
    kind: 'quota',
    retry: false,
    text: /needs 30 s left to start; the account has 12 s.*resets in 3:04:05/,
  },
  { mode: 'runs', kind: 'runs-limit', retry: false, text: /no reset time/ },
  { mode: 'aborted', kind: 'gpu-aborted', retry: true, text: /may still have been charged/ },
  { mode: 'null-error', kind: 'failed', retry: true, text: /The Space gave no reason/ },
] as const;

for (const f of FAILURES) {
  test(`a ${f.mode} refusal is shown, and never retried on its own`, async ({ page, request }) => {
    await resetMock(request, f.mode);
    await openStudio(page);
    await frontOnlySet(page);
    await page.getByRole('radio', { name: 'Crop fade' }).click();
    await page.getByRole('button', { name: 'Generate Front' }).click();

    const panel = page.locator(`[data-failure="${f.kind}"]`);
    await expect(panel).toBeVisible({ timeout: 15_000 });
    await expect(panel).toContainText(f.text);
    const retry = panel.getByRole('button', { name: 'Try again' });
    await expect(retry).toHaveCount(f.retry ? 1 : 0);
    if (f.mode === 'quota') {
      await expect(page.locator('[data-quota-left]')).toHaveAttribute('data-quota-left', '12');
    }

    // Nothing more goes out unless pressed. Not even a quota read after a failure.
    await page.waitForTimeout(2_500);
    const state = await mockState(request);
    expect(state.calls.generate).toBe(1);
    expect(state.calls.quota_check).toBe(0);

    if (f.retry) {
      await resetMock(request, 'ok');
      await retry.click();
      await expect(page.locator('.studio__set').getByAltText('Crop fade result, Front')).toBeVisible({
        timeout: 15_000,
      });
      expect((await mockState(request)).calls.generate).toBe(1);
    }
  });
}

test('no answer within the visible timeout says the Space is probably asleep', async ({
  page,
  request,
}) => {
  await resetMock(request, 'hang');
  await openStudio(page, '?studioTimeout=3000');
  await frontOnlySet(page);
  await page.getByRole('radio', { name: 'Crop fade' }).click();
  await page.getByRole('button', { name: 'Generate Front' }).click();
  await expect(page.locator('[data-stage="generating"]')).toContainText('gives up at 0:03');

  const panel = page.locator('[data-failure="timeout"]');
  await expect(panel).toBeVisible({ timeout: 10_000 });
  await expect(panel).toContainText('No answer from the Space in 0:03');
  await expect(panel).toContainText('probably asleep');
  await expect(panel).toContainText('may still have been charged');
  await expect(panel.getByRole('link', { name: 'Open the Space on Hugging Face' })).toHaveAttribute(
    'href',
    'https://huggingface.co/spaces/Delta247/haircut-studio',
  );
  expect((await mockState(request)).calls.generate).toBe(1);
});
