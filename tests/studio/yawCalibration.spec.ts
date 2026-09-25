import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from '@playwright/test';

/**
 * DIAGNOSTIC, no assertions: MediaPipe's yaw and face centre on the spike's own
 * input frames, beside what insightface measured on the same frames (spike doc
 * section 11).
 *
 * The angle targets (-51.7 / 0 / +53.6, +/-10) are insightface readings; the
 * guidance measures with MediaPipe. This prints whether the two agree, and
 * which sign MediaPipe's forward axis takes on the user's left, which is what
 * `YAW_SIGN` in src/studio/yaw.ts is set from.
 *
 * The frames are the developer's own (tools/studio-spike/captures/, gitignored).
 * They are read by the local dev server into a local browser. Nothing is sent.
 */

const CAPTURES = 'tools/studio-spike/captures';
const FRAMES = [
  // name, insightface yaw from spike doc section 11 (null: not recorded)
  { name: 'front', insightface: null },
  { name: 'front-motionclip', insightface: null },
  { name: 'left34', insightface: -51.7 },
  { name: 'right34', insightface: 53.6 },
  { name: 'profile-left', insightface: null },
  { name: 'profile-right', insightface: null },
] as const;

test('yaw calibration on the spike frames', async ({ page }) => {
  const present = FRAMES.filter((f) => existsSync(resolve(CAPTURES, `${f.name}.png`)));
  test.skip(present.length === 0, 'spike captures are local only and absent here');

  await page.goto('/');
  const rows = await page.evaluate(
    async ({ dir, names, modules }) => {
      // Browser-side imports, served and transformed by the dev server.
      const { createStudioLandmarker } = (await import(
        /* @vite-ignore */ modules.landmarker
      )) as typeof import('../../src/studio/landmarker');
      const { yawFromMatrix, faceCentreX, YAW_SIGN } = (await import(
        /* @vite-ignore */ modules.yaw
      )) as typeof import('../../src/studio/yaw');
      const landmarker = await createStudioLandmarker('IMAGE');
      const out = [];
      for (const name of names) {
        const img = new Image();
        img.src = `/${dir}/${name}.png`;
        await img.decode();
        const r = landmarker.detect(img);
        const m = r.facialTransformationMatrixes?.[0];
        const pts = r.faceLandmarks[0];
        out.push({
          name,
          width: img.naturalWidth,
          face: m !== undefined && pts !== undefined,
          rawAtan2Deg: m === undefined ? null : (Math.atan2(m.data[8], m.data[10]) * 180) / Math.PI,
          yaw: m === undefined ? null : yawFromMatrix(m.data),
          centreX: pts === undefined ? null : faceCentreX(pts),
          sign: YAW_SIGN,
        });
      }
      landmarker.close();
      return out;
    },
    {
      dir: CAPTURES,
      names: present.map((f) => f.name),
      modules: { landmarker: '/src/studio/landmarker.ts', yaw: '/src/studio/yaw.ts' },
    },
  );

  console.log('\n[yaw] MediaPipe on the spike frames (1024 crops, head centre at 0.5 by construction)');
  console.log('[yaw] frame              insightface   MP raw atan2   MP yaw (signed)   face centre x   offset px');
  for (const row of rows) {
    const ref = FRAMES.find((f) => f.name === row.name)?.insightface ?? null;
    const fmt = (v: number | null, d = 1) => (v === null ? '—' : v.toFixed(d));
    const offset = row.centreX === null ? null : (row.centreX - 0.5) * row.width;
    console.log(
      `[yaw] ${row.name.padEnd(18)} ${fmt(ref).padStart(11)}   ${fmt(row.rawAtan2Deg).padStart(12)}   ` +
        `${fmt(row.yaw).padStart(15)}   ${fmt(row.centreX, 3).padStart(13)}   ${fmt(offset, 0).padStart(9)}`,
    );
  }
  console.log(`[yaw] YAW_SIGN = ${rows[0]?.sign}`);
});
