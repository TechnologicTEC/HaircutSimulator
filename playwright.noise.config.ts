import { defineConfig } from '@playwright/test';
import { FIXTURES, fixturePath } from './tests/camera/fixtures';

/**
 * Identity-check noise: `npm run test:cam:noise`.
 *
 * REPORT-ONLY, and a separate config for the same reason as
 * playwright.soak.config.ts: it repeats the D12 identity statistic many times
 * per fixture, which is far longer than the standing suite should spend, and
 * it asserts nothing. `fullRunReporter` and `npm run test:cam` are unchanged.
 *
 * All six fixtures, because the noise depends on the frozen frame and the
 * limit it sizes applies to all six. NOISE_PAGES and NOISE_CYCLES set the
 * number of frozen frames and toggle cycles per frame (default 4 x 4).
 */
const headless = process.env.MIRROR_HEADLESS === '1';

export default defineConfig({
  testDir: './tests/noise',
  testMatch: /.*\.spec\.ts/,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 10 * 60_000,
  reporter: [['list']],

  webServer: {
    command: 'npm run dev',
    url: 'http://localhost:5173',
    reuseExistingServer: true,
    timeout: 120_000,
  },

  use: {
    baseURL: 'http://localhost:5173',
    headless,
  },

  projects: FIXTURES.map((fixture) => ({
    name: fixture.name,
    use: {
      launchOptions: {
        args: [
          '--use-fake-ui-for-media-stream',
          '--use-fake-device-for-media-stream',
          `--use-file-for-fake-video-capture=${fixturePath(fixture)}`,
          '--ignore-gpu-blocklist',
          '--enable-gpu-rasterization',
          ...(headless ? ['--enable-unsafe-swiftshader'] : []),
        ],
      },
    },
  })),
});
