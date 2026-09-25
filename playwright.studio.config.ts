import { defineConfig } from '@playwright/test';
import { resolve } from 'node:path';

/**
 * Studio UI tests: `npm run test:studio`.
 *
 * A SEPARATE CONFIG, like the local-clip one, so the standing camera suite's
 * count and meaning do not change. These run against a MOCK Space
 * (tests/studio/serve.mjs), never the real one: no network, no token, no quota.
 *
 * The fake camera is `dark-blonde.y4m`, which is the developer's own face (spike
 * doc, "Whose face"). Nothing leaves the machine here, but Studio's whole purpose
 * is sending a face, so its tests use only his.
 */
const headless = process.env.MIRROR_HEADLESS === '1';
const STUDIO_CLIP = resolve('tests/fixtures/camera/dark-blonde.y4m');

export default defineConfig({
  testDir: './tests/studio',
  testMatch: /.*\.spec\.ts/,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 90_000,
  reporter: [['list']],

  webServer: {
    command: 'node tests/studio/serve.mjs',
    url: 'http://localhost:5198',
    // Never reuse: a server already on this port could be proxying to the real Space.
    reuseExistingServer: false,
    timeout: 120_000,
  },

  use: {
    baseURL: 'http://localhost:5198',
    headless,
    launchOptions: {
      args: [
        '--use-fake-ui-for-media-stream',
        '--use-fake-device-for-media-stream',
        `--use-file-for-fake-video-capture=${STUDIO_CLIP}`,
        '--ignore-gpu-blocklist',
        '--enable-gpu-rasterization',
        ...(headless ? ['--enable-unsafe-swiftshader'] : []),
      ],
    },
  },
});
