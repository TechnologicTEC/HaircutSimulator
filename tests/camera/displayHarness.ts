import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';

/**
 * Shared machinery for the specs that check what reaches the screen:
 * `display.spec.ts`, `displayIdentity.spec.ts` and `rendered.spec.ts`.
 *
 * Not a spec file, so `fullRunReporter` does not count it and Playwright does
 * not run it.
 *
 * HOW CONTENT GETS INTO THE CAMERA. `getUserMedia` is wrapped by an init script:
 * the fake-capture stream is drawn into a canvas, the overlay below is painted
 * on top, and the canvas's own capture stream is handed to the app. So anything
 * painted here is in the frame the app uploads, in frame space, exactly as a
 * real feature would be, and passes through the real pipeline. Test-only;
 * nothing in `src/` knows about it. Everything stays inside the test browser --
 * screenshots are decoded in-page from a data: URL, which is not a network
 * request.
 */

/** A rectangle in frame space, as fractions of the frame. */
export interface FrameRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** 8-bit sRGB, as painted. */
export type Rgb = readonly [number, number, number];

/** A flat patch of one colour. */
export interface Patch extends FrameRect {
  readonly rgb: Rgb;
}

export interface CameraOverlay {
  /** Painted pure magenta. Magenta is not a hair colour and no preset renders it. */
  readonly marker?: FrameRect;
  readonly patches?: readonly Patch[];
}

/** The display specs' marker: top-left, where hair is least likely. */
export const MARKER: FrameRect = { x: 0.02, y: 0.03, w: 0.07, h: 0.09 };

/** Past one READOUT_INTERVAL_MS and one pass-3 redraw after a click. */
export const AFTER_CLICK_MS = 800;

declare global {
  interface Window {
    __freezeCamera?: () => void;
    __unfreezeCamera?: () => void;
  }
}

export async function installCameraOverlay(page: Page, overlay: CameraOverlay): Promise<void> {
  await page.addInitScript((spec: CameraOverlay) => {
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
      if (ctx === null) throw new Error('2d context unavailable for the camera overlay');

      const rect = (r: { x: number; y: number; w: number; h: number }): void => {
        ctx.fillRect(r.x * canvas.width, r.y * canvas.height, r.w * canvas.width, r.h * canvas.height);
      };

      let frozen = false;
      const paint = (): void => {
        if (frozen) return;
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        for (const patch of spec.patches ?? []) {
          ctx.fillStyle = `rgb(${patch.rgb[0]}, ${patch.rgb[1]}, ${patch.rgb[2]})`;
          rect(patch);
        }
        if (spec.marker !== undefined) {
          ctx.fillStyle = 'rgb(255, 0, 255)';
          rect(spec.marker);
        }
        requestAnimationFrame(paint);
      };
      paint();
      window.__freezeCamera = () => {
        frozen = true;
      };
      window.__unfreezeCamera = () => {
        if (!frozen) return;
        frozen = false;
        paint();
      };
      // No frame rate: a canvas capture with none emits only when the canvas
      // is painted, so freezing the painter freezes the stream.
      return canvas.captureStream();
    };
  }, overlay);
}

/**
 * Stop the stream, and confirm it stopped rather than assume it: no new frames
 * reach the app's video element over 1.5s. Pair with `?clock=unguarded`, which
 * keeps the loop segmenting, measuring and drawing the last frame.
 */
export async function freezeCamera(page: Page): Promise<void> {
  await page.evaluate(() => window.__freezeCamera?.());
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
}

/** The app's default face hold, `?facehold` unset: see readHold in src/mirror/devFlags.ts. */
const FACE_HOLD_MS = 2000;

/** The app's state publish interval, READOUT_INTERVAL_MS in src/mirror/useMirror.ts. */
const READOUT_MS = 250;

/** Consecutive readouts a face must be present at, on the frozen frame, to count as found. */
const FACE_CONFIRM_READOUTS = 4;

/** Consecutive readouts with a new face area, on the live stream, before freezing. */
const LIVE_FACE_READOUTS = 3;

/** Time given to the clip to move on after a frozen frame turned out to have no face. */
const RESUME_MS = 1500;

/**
 * Readouts the face must survive after the settle. Longer than the face hold,
 * so a face lost just before the check cannot read as present.
 */
const FACE_RECHECK_READOUTS = Math.ceil(FACE_HOLD_MS / READOUT_MS) + 3;

/**
 * How long to keep trying before failing. An attempt costs about 6s, plus the
 * caller's settle when the face survives the first check, so this allows at
 * least two settled attempts at the specs' 20s settle.
 */
export const FACE_TIMEOUT_MS = 90_000;

/** True if a face is reported on `readouts` consecutive readouts. */
async function faceThroughout(page: Page, readouts: number): Promise<boolean> {
  for (let i = 0; i < readouts; i++) {
    if ((await diag(page, 'faceAreaPx')) === '') return false;
    await page.waitForTimeout(READOUT_MS);
  }
  return true;
}

/**
 * Freeze the stream on a frame the landmarker finds a face in, let the
 * measurements settle on it, and confirm the face is still there -- or fail
 * saying why not.
 *
 * Whether a frozen frame has a face depended on the moment it froze: the D12
 * identity check had one on 3 of 6 fixtures in one run and 6 of 6 in the next,
 * same code. Without a face the D6 skin sample never runs, so the check cannot
 * see a skin-path bug.
 *
 * A face on the live stream is only a hint -- the frame that freezes is a few
 * frames later, and `faceAreaPx` is held for FACE_HOLD_MS after the detector
 * loses a face. So it waits for the face to be tracked live (a new area on
 * consecutive readouts), freezes, and confirms the face after the hold has
 * run out: anything reported then was found on the frozen frame itself.
 *
 * The landmarker can also lose a face on a frozen frame it found one in,
 * seconds later: `dark-blonde` confirmed a face, then had none at 48 of 48
 * samples after the settle. So the settle happens here, and the face is
 * checked again after it, over longer than the hold. Either miss resumes the
 * stream and tries the next face.
 *
 * Returns how many freezes it took.
 */
export async function freezeOnFace(
  page: Page,
  settleMs: number,
  timeoutMs = FACE_TIMEOUT_MS,
): Promise<number> {
  const deadline = Date.now() + timeoutMs;
  let attempts = 0;
  let seenLive = false;
  let lostAfterSettle = 0;
  let previous = '';
  let fresh = 0;
  while (Date.now() < deadline) {
    // Freeze only while the face is being tracked, not on one detection: a
    // held face repeats its last area, a tracked one reports a new area each
    // readout. After tracking was lost, freezing on the first new detection
    // failed ten times running on long-brown.
    const area = await diag(page, 'faceAreaPx');
    fresh = area !== '' && area !== previous ? fresh + 1 : 0;
    previous = area;
    if (fresh < LIVE_FACE_READOUTS) {
      await page.waitForTimeout(READOUT_MS);
      continue;
    }
    seenLive = true;
    attempts += 1;
    fresh = 0;
    await freezeCamera(page);
    await page.waitForTimeout(FACE_HOLD_MS + 2 * READOUT_MS);
    if (await faceThroughout(page, FACE_CONFIRM_READOUTS)) {
      await page.waitForTimeout(settleMs);
      if (await faceThroughout(page, FACE_RECHECK_READOUTS)) return attempts;
      lostAfterSettle += 1;
    }
    await page.evaluate(() => window.__unfreezeCamera?.());
    await page.waitForTimeout(RESUME_MS);
  }
  throw new Error(
    `No face on a frozen frame within ${timeoutMs / 1000}s: ` +
      (seenLive
        ? `${attempts} freeze(s) tried, ${lostAfterSettle} of them lost the face during the settle, ` +
          'the rest on freezing.'
        : 'the landmarker never reported a face on the live stream.') +
      ' The D6 skin sample runs only with a face, so this check cannot run.',
  );
}

export async function diag(page: Page, name: string): Promise<string> {
  const value = await page.getAttribute(`[data-diag="${name}"]`, 'data-value');
  if (value === null) throw new Error(`Diagnostic "${name}" not present in the DOM.`);
  return value;
}

export async function diagNumber(page: Page, name: string): Promise<number> {
  const raw = await diag(page, name);
  const value = Number.parseFloat(raw);
  if (!Number.isFinite(value)) throw new Error(`Diagnostic "${name}" is not numeric: "${raw}"`);
  return value;
}

export async function startCamera(page: Page, query: string): Promise<void> {
  await page.goto(`/${query}`);
  await page.getByRole('button', { name: 'Turn on camera' }).click();
  await page.waitForSelector('[data-mirror-phase="running"]', { timeout: 60_000 });
  // Recolour draws the mask view until a window exists, which would let a
  // recolour check pass against the wrong program. Wait for the window.
  await expect
    .poll(async () => diag(page, 'recolourRange'), {
      timeout: 30_000,
      message: 'no lightness window was produced, so recolour view never engages',
    })
    .not.toBe('');
}

export async function setView(page: Page, mirrored: boolean): Promise<void> {
  await page
    .getByRole('button', { name: mirrored ? 'Mirrored' : 'As others see you', exact: true })
    .click();
  await expect.poll(async () => diag(page, 'mirrored')).toBe(mirrored ? '1' : '0');
}

/** Picker buttons the display specs press, and the target id each selects. */
const TARGET_IDS = { Mask: '', Chestnut: 'chestnut', 'Jet black': 'jet' } as const;
export type TargetButton = keyof typeof TARGET_IDS;

export async function setTarget(page: Page, name: TargetButton): Promise<void> {
  await page.getByRole('button', { name, exact: true }).click();
  await expect.poll(async () => diag(page, 'targetId')).toBe(TARGET_IDS[name]);
  await page.waitForTimeout(AFTER_CLICK_MS);
}

/**
 * Decode a screenshot of the canvas in-page and run `measure` over its pixels.
 *
 * The screenshot is what the viewer sees, after the compositor, which is the
 * point: these specs are about the screen, not about a texture.
 */
async function screenshotPixels(page: Page): Promise<string> {
  const png = await page.locator('canvas.stage__canvas').screenshot();
  return png.toString('base64');
}

/** Where the marker is on screen: pixel count and centroid as a fraction of width. */
export async function markerOnScreen(page: Page): Promise<{ count: number; cx: number }> {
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
        // chroma subsampling and an sRGB round trip.
        if (data[i] > 170 && data[i + 1] < 100 && data[i + 2] > 170) {
          count += 1;
          sumX += x;
        }
      }
    }
    return { count, cx: count === 0 ? Number.NaN : sumX / count / width };
  }, await screenshotPixels(page));
}

/** Per-channel statistics over one box on screen. */
export interface BoxColour {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  /** Largest per-channel sd across the box: how flat the box actually is. */
  readonly sd: number;
  readonly n: number;
}

/**
 * Mean sRGB over each box, in screen fractions. Boxes should be inset from
 * whatever they sample, so edge blending from display scaling and chroma
 * subsampling stays out of the mean -- `sd` says whether it did.
 */
export async function boxColours(page: Page, boxes: readonly FrameRect[]): Promise<BoxColour[]> {
  return page.evaluate(
    async ({ b64, wanted }) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const canvas = new OffscreenCanvas(img.naturalWidth, img.naturalHeight);
      const ctx = canvas.getContext('2d');
      if (ctx === null) throw new Error('2d context unavailable for decoding');
      ctx.drawImage(img, 0, 0);
      const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
      return wanted.map((box) => {
        const x0 = Math.round(box.x * width);
        const y0 = Math.round(box.y * height);
        const x1 = Math.round((box.x + box.w) * width);
        const y1 = Math.round((box.y + box.h) * height);
        const sum = [0, 0, 0];
        const sq = [0, 0, 0];
        let n = 0;
        for (let y = y0; y < y1; y++) {
          for (let x = x0; x < x1; x++) {
            const i = (y * width + x) * 4;
            for (let c = 0; c < 3; c++) {
              sum[c] += data[i + c];
              sq[c] += data[i + c] * data[i + c];
            }
            n += 1;
          }
        }
        const mean = sum.map((s) => s / Math.max(1, n));
        const sd = sq.map((s, c) => Math.sqrt(Math.max(0, s / Math.max(1, n) - mean[c] * mean[c])));
        return { r: mean[0], g: mean[1], b: mean[2], sd: Math.max(...sd), n };
      });
    },
    { b64: await screenshotPixels(page), wanted: boxes },
  );
}
