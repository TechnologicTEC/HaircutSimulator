import { defineConfig } from '@playwright/test';
import { FIXTURES, fixturePath } from './tests/camera/fixtures';

/**
 * Sustained run: `npm run test:cam:soak`.
 *
 * REPORT-ONLY, and a separate config on purpose, the same way
 * playwright.local.config.ts is. It holds Mirror open for five minutes, which
 * is longer than the standing suite should spend on one check, and it asserts
 * nothing yet. Keeping it out of `tests/camera/` means `fullRunReporter` and
 * `npm run test:cam` are unchanged by it.
 *
 * Baseline fixture only: the frame-rate claims are stated against it.
 */
const headless = process.env.MIRROR_HEADLESS === '1';
const baseline = FIXTURES.filter((fixture) => fixture.baseline === true);

export default defineConfig({
  testDir: './tests/soak',
  testMatch: /.*\.spec\.ts/,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  // Five minutes of sampling plus startup and five traces.
  timeout: 9 * 60_000,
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

  projects: baseline.map((fixture) => ({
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
