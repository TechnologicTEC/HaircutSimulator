import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { HAIR_TARGETS, rampOverflow, rampPosition, rampSample } from '../../src/colour/ramp';
import { linearToSrgb, okLabToLinearRgb, srgbToOkLab } from '../../src/colour/lms';
import {
  boxColours,
  FACE_TIMEOUT_MS,
  diagNumber,
  freezeOnFace,
  installCameraOverlay,
  setTarget,
  setView,
  startCamera,
} from './displayHarness';
import type { BoxColour, FrameRect, Patch, Rgb, TargetButton } from './displayHarness';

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
 * HOW. Flat patches are painted into the camera stream along the bottom of the
 * frame (see displayHarness.ts): a row of greys spanning black to white, and
 * under it a row of coloured patches. Two dev flags make them readable:
 *
 *   ?overlay=off   mask view shows the camera frame untinted, so a screenshot
 *                  in mask view is the INPUT the shader receives, after the
 *                  capture stream's own colour conversion rather than as painted
 *   ?coverall=1    the recolour pass treats every pixel as hair, so the patches
 *                  are recoloured wherever the real mask is
 *
 * The stream is frozen, so every screenshot is of one frame, and the lightness
 * window is read before and after each recolour screenshot and must not move.
 * It freezes on a frame with a face (freezeOnFace), so every run measures the
 * same kind of frame: without a face the D6 skin reference is not refreshed,
 * and whether one was present used to depend on the moment the stream froze.
 * Expected output is `rampSample(target, L_in, window)` encoded to 8-bit sRGB;
 * observed is the recolour screenshot over the same patch.
 *
 * WHY COLOURED INPUT. Under `coverall` the output depends on the input only
 * through its OKLab L, so a neutral grey exercises the sRGB decode and the L
 * row of the matrices on the one axis where the three channels are equal. A
 * bug in one channel's weight, or in the a/b rows feeding back into L, shows
 * only off that axis. The coloured row is there for that.
 *
 * WHY TWO PRESETS. Chestnut sits at the width anchor; jet is the darkest
 * preset and is bounded by the §4.9 display floor, so its extension below the
 * window runs into the L = 0 clamp far sooner. A preset-specific bug -- a
 * slope uniform, a ramp upload -- passes on chestnut alone.
 *
 * `coverall` changes only what pass 3 draws. The mask, the colour measurement
 * and therefore the window are those of the real hair.
 */

const TARGETS: readonly TargetButton[] = ['Chestnut', 'Jet black'];

/** 8-bit grey levels, dense at the dark end where the extension works hardest. */
const LEVELS = [0, 8, 16, 24, 32, 48, 64, 80, 96, 112, 128, 160, 192, 224, 255] as const;

/**
 * Coloured inputs: the six primaries and secondaries at full value (no pure
 * magenta, which is the display specs' marker colour), dark saturated
 * primaries, and hair- and skin-like tones.
 */
const COLOURS: readonly Rgb[] = [
  [255, 0, 0],
  [0, 255, 0],
  [0, 0, 255],
  [255, 255, 0],
  [0, 255, 255],
  [128, 0, 255],
  [255, 128, 0],
  [96, 0, 0],
  [0, 64, 0],
  [0, 0, 96],
  [60, 36, 20],
  [120, 72, 40],
  [200, 160, 60],
  [224, 172, 140],
  [40, 40, 80],
];

/**
 * The strip step 1 used (y 0.86, h 0.11), split into two rows of half height,
 * so the frame area painted over -- and with it the mask and the window -- is
 * unchanged.
 */
const ROW_H = 0.055;
const GREY_ROW = { x: 0.02, y: 0.86, w: 0.96 } as const;
const COLOUR_ROW = { x: 0.02, y: 0.86 + ROW_H, w: 0.96 } as const;

function row(origin: { x: number; y: number; w: number }, colours: readonly Rgb[]): Patch[] {
  return colours.map((rgb, i) => ({
    x: origin.x + (origin.w / colours.length) * i,
    y: origin.y,
    w: origin.w / colours.length,
    h: ROW_H,
    rgb,
  }));
}

const PATCHES: Patch[] = [
  ...row(GREY_ROW, LEVELS.map((v): Rgb => [v, v, v])),
  ...row(COLOUR_ROW, COLOURS),
];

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

type Target = (typeof HAIR_TARGETS)[number];

function expectedExact(target: Target, L: number, window: { low: number; high: number }): number[] {
  const lin = okLabToLinearRgb(rampSample(target, L, window.low, window.high));
  return [encodeExact(lin.r), encodeExact(lin.g), encodeExact(lin.b)];
}

async function windowNow(page: Page): Promise<{ low: number; high: number }> {
  const low = await diagNumber(page, 'recolourRange');
  const width = await diagNumber(page, 'recolourWidth');
  return { low, high: low + width };
}

const label = (rgb: Rgb): string => (rgb[0] === rgb[1] && rgb[1] === rgb[2] ? String(rgb[0]) : rgb.join(','));

test('the recolour on screen matches rampSample', async ({ page }, testInfo) => {
  test.setTimeout(150_000 + FACE_TIMEOUT_MS);

  await installCameraOverlay(page, { patches: PATCHES });
  await startCamera(page, '?clock=unguarded&colour=10&overlay=off&coverall=1');
  // Unmirrored, so a patch's screen position is its frame position.
  // Handedness is display.spec.ts's job.
  await setView(page, false);
  const freezes = await freezeOnFace(page, FROZEN_SETTLE_MS);

  await setTarget(page, 'Mask');
  const input: BoxColour[] = await boxColours(page, BOXES);
  const inputL = input.map((inp) => srgbToOkLab(inp.r / 255, inp.g / 255, inp.b / 255).L);

  const rows: string[] = [
    `--- ${testInfo.project.name} ---`,
    `  froze on a face after ${freezes} freeze(s)`,
  ];
  const results: { name: string; grey: number; colour: number; drift: number }[] = [];

  for (const button of TARGETS) {
    const target = HAIR_TARGETS.find((t) => t.name === button);
    if (target === undefined) throw new Error(`no preset named ${button}`);

    await setTarget(page, button);
    const before = await windowNow(page);
    const output: BoxColour[] = await boxColours(page, BOXES);
    const after = await windowNow(page);

    rows.push(
      `  ${target.id}: window ${before.low.toFixed(4)}-${before.high.toFixed(4)}` +
        ` (after ${after.low.toFixed(4)}-${after.high.toFixed(4)})`,
      '  input       | in sRGB (sd)      | L_in   | t       | expected    | observed         | max|d|',
    );
    let windowDrift = 0;
    let worstGrey = 0;
    let worstColour = 0;
    PATCHES.forEach((patch, i) => {
      const inp = input[i];
      const L = inputL[i];
      const t = rampPosition(L, before.low, before.high) + rampOverflow(L, before.low, before.high);
      const lin = okLabToLinearRgb(rampSample(target, L, before.low, before.high));
      const expected = [encode(lin.r), encode(lin.g), encode(lin.b)];
      const atAfter = expectedExact(target, L, after);
      const drift = expectedExact(target, L, before).map((v, c) => Math.abs(v - atAfter[c]));
      windowDrift = Math.max(windowDrift, ...drift);
      const out = output[i];
      const observed = [out.r, out.g, out.b];
      const delta = Math.max(...observed.map((o, c) => Math.abs(o - expected[c])));
      if (i < LEVELS.length) worstGrey = Math.max(worstGrey, delta);
      else worstColour = Math.max(worstColour, delta);
      rows.push(
        `  ${label(patch.rgb).padStart(11)} | ` +
          `${inp.r.toFixed(0)},${inp.g.toFixed(0)},${inp.b.toFixed(0)} (${inp.sd.toFixed(1)})`.padEnd(18) +
          `| ${L.toFixed(4)} | ${t.toFixed(3).padStart(7)} | ` +
          `${expected.join(',')}`.padEnd(12) +
          `| ${observed.map((o) => o.toFixed(1)).join(',')}`.padEnd(19) +
          `| ${delta.toFixed(1)}  (out sd ${out.sd.toFixed(1)})`,
      );
    });
    rows.push(
      `  ${target.id}: max|d| greys ${worstGrey.toFixed(1)}, colours ${worstColour.toFixed(1)};` +
        ` expected output moved ${windowDrift.toFixed(3)} codes between the two window reads`,
    );
    results.push({ name: target.id, grey: worstGrey, colour: worstColour, drift: windowDrift });
  }

  const report = rows.join('\n');
  // eslint-disable-next-line no-console
  console.log(report);
  await testInfo.attach('rendered-vs-rampSample', { body: report });

  for (const { name, grey, colour, drift } of results) {
    // The comparison is only valid against the window the shader actually used.
    expect(
      drift,
      `${name}: the window moved enough during the capture to change the expected output\n${report}`,
    ).toBeLessThanOrEqual(MAX_WINDOW_DRIFT_CODES);
    expect(grey, `${name}: rendered output differs from rampSample on grey input\n${report}`).toBeLessThanOrEqual(
      MAX_CODES,
    );
    expect(
      colour,
      `${name}: rendered output differs from rampSample on coloured input\n${report}`,
    ).toBeLessThanOrEqual(MAX_CODES);
  }
});
