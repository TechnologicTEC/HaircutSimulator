import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

/**
 * D12: display handedness. Assertions, unlike the other diagnostic specs here.
 *
 *   npx playwright test display
 *
 * Two claims, each tested directly:
 *
 * 1. THE TWO PASS-3 PROGRAMS AGREE ABOUT HANDEDNESS, AND THE TOGGLE FLIPS BOTH.
 *    composite.frag used to mirror and recolour.frag did not, so picking a
 *    preset flipped the view left-for-right. A magenta square is painted into
 *    the camera stream at the frame's LEFT edge, before the app ever sees it,
 *    and its screen side is read from a screenshot in mask view and in recolour
 *    view, in both toggle states. Mirrored puts it on the screen's right; as
 *    others see you puts it on the left; mask and recolour agree in each.
 *
 * 2. THE TOGGLE IS DISPLAY ONLY. On a frozen frame, the latest window offsets
 *    and per-side clamp fractions are sampled mirrored, unmirrored, then
 *    mirrored again, and the unmirrored mean is compared with the mirrored one
 *    in standard errors. A no-toggle control is printed beside it. A
 *    measurement that read the flag would swap left and right, which on these
 *    fixtures is a difference of whole percent, not of noise.
 *
 * HOW THE MARKER GETS IN. `getUserMedia` is wrapped by an init script: the
 * fake-capture stream is drawn into a canvas with the marker on top, and the
 * canvas's own capture stream is handed to the app. So the marker is in the
 * frame the app uploads, in frame space, exactly as a real feature would be,
 * and passes through the real display path. Test-only; nothing in `src/`
 * knows about it. Everything stays inside the test browser -- the screenshot is
 * decoded in-page from a data: URL, which is not a network request.
 *
 * The marker sits in the top-left corner because hair is least likely there,
 * and a marker inside the mask would be recoloured away in recolour view.
 */

/** Frame-space position and size of the marker, as fractions of the frame. */
const MARKER = { x: 0.02, y: 0.03, w: 0.07, h: 0.09 } as const;

/** Past one READOUT_INTERVAL_MS and one pass-3 redraw after a click. */
const AFTER_CLICK_MS = 800;

/** The range EMA is 0.1 per reading; at ?colour=10 this is ~200 readings, 0.9^200 ~ 1e-9. */
const FROZEN_SETTLE_MS = 20_000;

/** Latest-reading samples per phase, spaced past the state publish interval. */
const SAMPLES = 12;
const SAMPLE_GAP_MS = 600;

/**
 * Floor on the tolerance, for fixtures where the frozen frame measures
 * bit-identically every reading and the standard error is exactly zero.
 * A measurement that read the display flag would swap the halves:
 * `clampedLeft` and `clampedRight` differ by 0.08-0.11 on the fixtures checked.
 * 1e-6 is five orders below that.
 */
const IDENTITY_FLOOR = 1e-6;

/**
 * Standard errors allowed between the mirrored and unmirrored means.
 *
 * NOT a range comparison, which is what this first shipped as and why it failed
 * on `thick-straight-dark` with no effect present: readings jitter slightly
 * even on a frozen frame there (the landmarker and the sample grid are not
 * bit-stable), and the range of 24 samples is larger than the range of 16 by
 * construction. A tolerance goes against the sd of the statistic being compared
 * -- here a difference of two means -- not against a spread of its inputs.
 */
const MAX_SE = 4;

/**
 * Multiple of the no-toggle control difference also allowed.
 *
 * Readings on a frozen frame are autocorrelated -- the landmark path and the
 * face hold carry state from one reading to the next -- so a standard error
 * computed as if they were independent understates the real noise. Measured on
 * `thick-straight-dark`: a no-toggle control of 4.5 SE on `windowOffsetLow`.
 * The control is the noise as it actually is, so the bound takes whichever is
 * larger. A planted left/right swap still cleared it by an order of magnitude
 * (offset 1.66e-3 against a control of 5.9e-5; left clamp 0.055 against 6.3e-4).
 */
const MAX_CONTROL = 3;

const MEASURED = ['windowOffsetLow', 'windowOffsetHigh', 'clampedSides', 'clampedRight'] as const;
type Reading = Record<(typeof MEASURED)[number], number>;

declare global {
  interface Window {
    __freezeCamera?: () => void;
  }
}

async function installMarker(page: Page): Promise<void> {
  await page.addInitScript((marker) => {
    const media = navigator.mediaDevices;
    const original = media.getUserMedia.bind(media);
    media.getUserMedia = async (constraints?: MediaStreamConstraints) => {
      const source = await original(constraints);
      const video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.srcObject = source;
      await video.play();

      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext('2d');
      if (ctx === null) throw new Error('2d context unavailable for the marker stream');

      let frozen = false;
      const paint = (): void => {
        if (frozen) return;
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        ctx.fillStyle = 'rgb(255, 0, 255)';
        ctx.fillRect(
          marker.x * canvas.width,
          marker.y * canvas.height,
          marker.w * canvas.width,
          marker.h * canvas.height,
        );
        requestAnimationFrame(paint);
      };
      paint();
      window.__freezeCamera = () => {
        frozen = true;
      };
      // No frame rate: a canvas capture with none emits only when the canvas
      // is painted, so freezing the painter freezes the stream.
      return canvas.captureStream();
    };
  }, MARKER);
}

async function diag(page: Page, name: string): Promise<string> {
  const value = await page.getAttribute(`[data-diag="${name}"]`, 'data-value');
  if (value === null) throw new Error(`Diagnostic "${name}" not present in the DOM.`);
  return value;
}

async function startCamera(page: Page, query: string): Promise<void> {
  await page.goto(`/${query}`);
  await page.getByRole('button', { name: 'Turn on camera' }).click();
  await page.waitForSelector('[data-mirror-phase="running"]', { timeout: 60_000 });
  // Recolour draws the mask view until a window exists, which would let the
  // handedness check pass against the wrong program. Wait for the window.
  await expect
    .poll(async () => diag(page, 'recolourRange'), {
      timeout: 30_000,
      message: 'no lightness window was produced, so recolour view never engages',
    })
    .not.toBe('');
}

async function setView(page: Page, mirrored: boolean): Promise<void> {
  await page
    .getByRole('button', { name: mirrored ? 'Mirrored' : 'As others see you', exact: true })
    .click();
  await expect.poll(async () => diag(page, 'mirrored')).toBe(mirrored ? '1' : '0');
}

async function setTarget(page: Page, name: 'Mask' | 'Chestnut'): Promise<void> {
  await page.getByRole('button', { name, exact: true }).click();
  await expect
    .poll(async () => diag(page, 'targetId'))
    .toBe(name === 'Mask' ? '' : 'chestnut');
  await page.waitForTimeout(AFTER_CLICK_MS);
}

/** Where the marker is on screen: pixel count and centroid as a fraction of width. */
async function markerOnScreen(page: Page): Promise<{ count: number; cx: number }> {
  const png = await page.locator('canvas.stage__canvas').screenshot();
  return page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const canvas = new OffscreenCanvas(img.naturalWidth, img.naturalHeight);
    const ctx = canvas.getContext('2d');
    if (ctx === null) throw new Error('2d context unavailable for decoding');
    ctx.drawImage(img, 0, 0);
    const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    let count = 0;
    let sumX = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        // Loose on purpose: the marker has been through a capture stream's
        // chroma subsampling and an sRGB round trip. Magenta is not a hair
        // colour and no preset renders it.
        if (data[i] > 170 && data[i + 1] < 100 && data[i + 2] > 170) {
          count += 1;
          sumX += x;
        }
      }
    }
    return { count, cx: count === 0 ? Number.NaN : sumX / count / width };
  }, png.toString('base64'));
}

async function readLatest(page: Page): Promise<Reading> {
  const out = {} as Reading;
  for (const name of MEASURED) {
    const raw = await diag(page, name);
    const value = Number.parseFloat(raw);
    if (!Number.isFinite(value)) throw new Error(`"${name}" is not numeric: "${raw}"`);
    out[name] = value;
  }
  return out;
}

async function sample(page: Page): Promise<Reading[]> {
  const out: Reading[] = [];
  for (let i = 0; i < SAMPLES; i++) {
    out.push(await readLatest(page));
    await page.waitForTimeout(SAMPLE_GAP_MS);
  }
  return out;
}

function moments(name: keyof Reading, ...sets: Reading[][]): { mean: number; variance: number; n: number } {
  const values = sets.flat().map((r) => r[name]);
  const n = values.length;
  const mean = values.reduce((a, b) => a + b, 0) / n;
  const variance = values.reduce((a, b) => a + (b - mean) * (b - mean), 0) / Math.max(1, n - 1);
  return { mean, variance, n };
}

/** Difference of two means and its standard error. */
function compare(
  name: keyof Reading,
  left: Reading[][],
  right: Reading[][],
): { diff: number; se: number } {
  const a = moments(name, ...left);
  const b = moments(name, ...right);
  return { diff: Math.abs(a.mean - b.mean), se: Math.sqrt(a.variance / a.n + b.variance / b.n) };
}

test('mask view and recolour view agree on handedness, and the toggle flips both', async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  await installMarker(page);
  await startCamera(page, '');

  // Opens mirrored, and a restart is not needed to prove it: D12 says every
  // session starts that way.
  expect(await diag(page, 'mirrored'), 'the view should open mirrored').toBe('1');

  const rows: string[] = [];
  const sides: Record<string, { count: number; cx: number }> = {};
  for (const mirrored of [true, false]) {
    await setView(page, mirrored);
    for (const target of ['Mask', 'Chestnut'] as const) {
      await setTarget(page, target);
      const found = await markerOnScreen(page);
      const key = `${mirrored ? 'mirrored' : 'as-others'}/${target}`;
      sides[key] = found;
      rows.push(`  ${key.padEnd(20)} marker px ${String(found.count).padStart(6)}  x ${found.cx.toFixed(3)}`);
    }
  }
  const report = [`--- ${testInfo.project.name} ---`, ...rows].join('\n');
  // eslint-disable-next-line no-console
  console.log(report);
  await testInfo.attach('display-handedness', { body: report });

  for (const [key, found] of Object.entries(sides)) {
    expect(found.count, `marker not found in ${key}\n${report}`).toBeGreaterThan(50);
  }

  // The marker is at the frame's left edge. A mirror shows it on the right.
  for (const target of ['Mask', 'Chestnut']) {
    expect(sides[`mirrored/${target}`].cx, `mirrored ${target}\n${report}`).toBeGreaterThan(0.75);
    expect(sides[`as-others/${target}`].cx, `as others see you, ${target}\n${report}`).toBeLessThan(
      0.25,
    );
  }
});

test('the toggle changes nothing that is measured', async ({ page }, testInfo) => {
  test.setTimeout(150_000);
  await installMarker(page);
  // Unguarded: the loop keeps segmenting and measuring the last frame after
  // the stream freezes, so readings keep landing. colour=10 only so the range
  // EMA settles inside the test; the flag under test does not touch cadence.
  await startCamera(page, '?clock=unguarded&colour=10');
  await setTarget(page, 'Chestnut');

  await page.evaluate(() => window.__freezeCamera?.());
  // Confirm the freeze rather than assume it: no new frames reach the app.
  const framesAfterFreeze = await page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const video = document.querySelector('video.stage__source') as HTMLVideoElement;
        let n = 0;
        const tick = (): void => {
          n += 1;
          video.requestVideoFrameCallback(tick);
        };
        setTimeout(() => {
          video.requestVideoFrameCallback(tick);
          setTimeout(() => resolve(n), 1500);
        }, 500);
      }),
  );
  expect(framesAfterFreeze, 'the camera stream did not freeze').toBeLessThanOrEqual(1);

  await page.waitForTimeout(FROZEN_SETTLE_MS);

  // Control: two blocks, no toggle between them.
  const countBefore = Number(await diag(page, 'readingCount'));
  const a1 = await sample(page);
  const a2 = await sample(page);
  await setView(page, false);
  const b = await sample(page);
  await setView(page, true);
  const c = await sample(page);
  const countAfter = Number(await diag(page, 'readingCount'));

  const rows: string[] = [
    `--- ${testInfo.project.name} ---`,
    `  readings during the check: ${countAfter - countBefore}`,
  ];
  // Reference is mirrored BOTH before and after the unmirrored block, so a
  // slow drift brackets rather than masquerading as an effect. The control is
  // the same comparison with no toggle at all, printed to show what the noise
  // looks like on this fixture.
  for (const name of MEASURED) {
    const control = compare(name, [a1], [a2]);
    const toggled = compare(name, [a2, c], [b]);
    rows.push(
      `  ${name.padEnd(18)} mirrored ${moments(name, a2, c).mean.toFixed(6)}` +
        `  as-others ${moments(name, b).mean.toFixed(6)}` +
        `  control |d| ${control.diff.toExponential(2)} (se ${control.se.toExponential(2)})` +
        `  toggle |d| ${toggled.diff.toExponential(2)} (se ${toggled.se.toExponential(2)})`,
    );
  }
  const report = rows.join('\n');
  // eslint-disable-next-line no-console
  console.log(report);
  await testInfo.attach('display-identity', { body: report });

  // Identity is vacuous if nothing was measured after the toggle. Four phases
  // of ~5s at 10Hz should land well over a hundred readings.
  expect(countAfter - countBefore, `readings stopped on the frozen frame
${report}`).toBeGreaterThan(
    50,
  );
  for (const name of MEASURED) {
    const { diff, se } = compare(name, [a2, c], [b]);
    const control = compare(name, [a1], [a2]).diff;
    expect(diff, `${name} moved with the display toggle\n${report}`).toBeLessThanOrEqual(
      Math.max(MAX_SE * se, MAX_CONTROL * control, IDENTITY_FLOOR),
    );
  }
});
