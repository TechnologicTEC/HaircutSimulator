import { expect, test } from '@playwright/test';
import {
  MARKER,
  diag,
  installCameraOverlay,
  markerOnScreen,
  setTarget,
  setView,
  startCamera,
} from './displayHarness';

/**
 * D12: display handedness. In the gate (`test:cam:fast`).
 *
 *   npx playwright test display.spec
 *
 * THE TWO PASS-3 PROGRAMS AGREE ABOUT HANDEDNESS, AND THE TOGGLE FLIPS BOTH.
 * composite.frag used to mirror and recolour.frag did not, so picking a preset
 * flipped the view left-for-right. A magenta square is painted into the camera
 * stream at the frame's LEFT edge, before the app ever sees it, and its screen
 * side is read from a screenshot in mask view and in recolour view, in both
 * toggle states. Mirrored puts it on the screen's right; as others see you puts
 * it on the left; mask and recolour agree in each.
 *
 * That the toggle is display only is `displayIdentity.spec.ts`, which runs in
 * the full suite only: it holds a frozen frame for 20s per fixture, which was
 * most of the gate's time.
 *
 * The marker sits in the top-left corner because hair is least likely there,
 * and a marker inside the mask would be recoloured away in recolour view.
 */

test('mask view and recolour view agree on handedness, and the toggle flips both', async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  await installCameraOverlay(page, { marker: MARKER });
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
