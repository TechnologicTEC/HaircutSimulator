import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { HAIR_TARGETS, rampOverflow, rampPosition, rampSample } from '../../src/colour/ramp';
import { linearToSrgb, okLabToLinearRgb, srgbToOkLab } from '../../src/colour/lms';
import {
  boxColours,
  diagNumber,
  freezeCamera,
  installCameraOverlay,
  setTarget,
  setView,
  startCamera,
} from './displayHarness';
import type { BoxColour, FrameRect, GreyPatch } from './displayHarness';

/**
 * SPEC §8 plan, step 1: what reaches the screen, against `rampSample`.
 * FULL SUITE ONLY, and it asserts.
 *
 *   npx playwright test rendered
 *
 * `rampSample` in src/colour/ramp.ts is the written specification of
 * `recolour.frag`; `tests/ramp.test.ts` asserts the specification and nothing
 * asserted the shader. This compares the two on real pixels, which settles two
 * questions nothing else could: does the shader match its specification, and
 * does the ramp extension below and above the window actually reach the screen.
 *
 * HOW. Flat grey patches spanning black to white are painted into the camera
 * stream along the bottom of the frame (see displayHarness.ts). Two dev flags
 * make them readable:
 *
 *   ?overlay=off   mask view shows the camera frame untinted, so a screenshot
 *                  in mask view is the INPUT the shader receives, after the
 *                  capture stream's own colour conversion rather than as painted
 *   ?coverall=1    the recolour pass treats every pixel as hair, so the patches
 *                  are recoloured wherever the real mask is
 *
 * The stream is frozen, so both screenshots are of one frame, and the lightness
 * window is read before and after the recolour screenshot and must not move.
 * Expected output is `rampSample(target, L_in, window)` encoded to 8-bit sRGB;
 * observed is the recolour screenshot over the same patch.
 *
 * `coverall` changes only what pass 3 draws. The mask, the colour measurement
 * and therefore the window are those of the real hair.
 */

const TARGET_ID = 'chestnut';

/** 8-bit grey levels, dense at the dark end where the extension works hardest. */
const LEVELS = [0, 8, 16, 24, 32, 48, 64, 80, 96, 112, 128, 160, 192, 224, 255] as const;

const STRIP = { x: 0.02, y: 0.86, w: 0.96, h: 0.11 } as const;

const PATCHES: GreyPatch[] = LEVELS.map((value, i) => ({
  x: STRIP.x + (STRIP.w / LEVELS.length) * i,
  y: STRIP.y,
  w: STRIP.w / LEVELS.length,
  h: STRIP.h,
  value,
}));

/** The middle of each patch, away from its edges and their blending. */
const INSET = 0.3;
const BOXES: FrameRect[] = PATCHES.map((p) => ({
  x: p.x + p.w * INSET,
  y: p.y + p.h * INSET,
  w: p.w * (1 - 2 * INSET),
  h: p.h * (1 - 2 * INSET),
}));

/** Same settle as displayIdentity: the range EMA converges on the frozen frame at ?colour=10. */
const FROZEN_SETTLE_MS = 20_000;

/**
 * Largest per-channel disagreement allowed, in 8-bit codes.
 *
 * Calibrated from this spec's own output (SPEC §8, step 1): across six
 * fixtures and 90 patches the largest disagreement was 1 code, on two patches,
 * and every other patch matched exactly. 2 is that maximum plus one code. A
 * real divergence is nowhere near it: with the extension replaced by a clamp,
 * the patches below the window miss by tens of codes.
 */
const MAX_CODES = 2;

/**
 * How far the expected colour may move between the window read before and the
 * window read after the recolour screenshot, in codes. On fixtures whose frozen
 * frame jitters the window moves by ~1e-4, which is harmless; what matters is
 * whether that movement changes the expected output, so that is what is bounded.
 */
const MAX_WINDOW_DRIFT_CODES = 0.5;

const encodeExact = (linear: number): number =>
  linearToSrgb(Math.min(1, Math.max(0, linear))) * 255;
const encode = (linear: number): number => Math.round(encodeExact(linear));

function expectedExact(
  target: (typeof HAIR_TARGETS)[number],
  L: number,
  window: { low: number; high: number },
): number[] {
  const lin = okLabToLinearRgb(rampSample(target, L, window.low, window.high));
  return [encodeExact(lin.r), encodeExact(lin.g), encodeExact(lin.b)];
}

async function windowNow(page: Page): Promise<{ low: number; high: number }> {
  const low = await diagNumber(page, 'recolourRange');
  const width = await diagNumber(page, 'recolourWidth');
  return { low, high: low + width };
}

test('the recolour on screen matches rampSample', async ({ page }, testInfo) => {
  test.setTimeout(150_000);
  const target = HAIR_TARGETS.find((t) => t.id === TARGET_ID);
  if (target === undefined) throw new Error(`no preset ${TARGET_ID}`);

  await installCameraOverlay(page, { patches: PATCHES });
  await startCamera(page, '?clock=unguarded&colour=10&overlay=off&coverall=1');
  // Unmirrored, so a patch's screen position is its frame position.
  // Handedness is display.spec.ts's job.
  await setView(page, false);
  await freezeCamera(page);
  await page.waitForTimeout(FROZEN_SETTLE_MS);

  await setTarget(page, 'Mask');
  const input: BoxColour[] = await boxColours(page, BOXES);

  await setTarget(page, 'Chestnut');
  const before = await windowNow(page);
  const output: BoxColour[] = await boxColours(page, BOXES);
  const after = await windowNow(page);

  const rows: string[] = [
    `--- ${testInfo.project.name} --- window ${before.low.toFixed(4)}-${before.high.toFixed(4)}` +
      ` (after ${after.low.toFixed(4)}-${after.high.toFixed(4)})`,
    '  level | in sRGB (sd)      | L_in   | t       | expected    | observed    | max|d|',
  ];
  const deltas: number[] = [];
  let windowDrift = 0;
  PATCHES.forEach((patch, i) => {
    const inp = input[i];
    const L = srgbToOkLab(inp.r / 255, inp.g / 255, inp.b / 255).L;
    const t = rampPosition(L, before.low, before.high) + rampOverflow(L, before.low, before.high);
    const lin = okLabToLinearRgb(rampSample(target, L, before.low, before.high));
    const expected = [encode(lin.r), encode(lin.g), encode(lin.b)];
    const atAfter = expectedExact(target, L, after);
    const drift = expectedExact(target, L, before).map((v, c) => Math.abs(v - atAfter[c]));
    windowDrift = Math.max(windowDrift, ...drift);
    const out = output[i];
    const observed = [out.r, out.g, out.b];
    const delta = Math.max(...observed.map((o, c) => Math.abs(o - expected[c])));
    deltas.push(delta);
    rows.push(
      `  ${String(patch.value).padStart(5)} | ` +
        `${inp.r.toFixed(0)},${inp.g.toFixed(0)},${inp.b.toFixed(0)} (${inp.sd.toFixed(1)})`.padEnd(18) +
        `| ${L.toFixed(4)} | ${t.toFixed(3).padStart(7)} | ` +
        `${expected.join(',')}`.padEnd(12) +
        `| ${observed.map((o) => o.toFixed(1)).join(',')}`.padEnd(14) +
        `| ${delta.toFixed(1)}  (out sd ${out.sd.toFixed(1)})`,
    );
  });
  rows.push(`  expected output moved ${windowDrift.toFixed(3)} codes between the two window reads`);
  const report = rows.join('\n');
  // eslint-disable-next-line no-console
  console.log(report);
  await testInfo.attach('rendered-vs-rampSample', { body: report });

  // The comparison is only valid against the window the shader actually used.
  expect(
    windowDrift,
    `the window moved enough during the capture to change the expected output\n${report}`,
  ).toBeLessThanOrEqual(MAX_WINDOW_DRIFT_CODES);
  expect(Math.max(...deltas), `rendered output differs from rampSample\n${report}`).toBeLessThanOrEqual(MAX_CODES);
});
