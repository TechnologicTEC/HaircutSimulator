import { defineConfig } from '@playwright/test';
import { FIXTURES, fixturePath } from './tests/camera/fixtures';

/**
 * Camera fixture tests: `npm run test:cam`.
 *
 * A live webcam is not a test fixture — it varies by lighting, distance and who
 * is sitting in front of it. Chrome will accept a Y4M file as a camera instead,
 * which is what makes these reproducible.
 *
 * The fake-capture flag is set at browser launch, so each fixture needs its own
 * browser. That is why there is one project per fixture rather than one project
 * and a loop.
 *
 * Headed by default. The frame-rate gate is meaningless under a software
 * rasteriser, and headless Chromium falls back to SwiftShader — a green run
 * there would say nothing about whether the pipeline is fast enough. Set
 * MIRROR_HEADLESS=1 to override, and expect the frame-rate assertion to skip
 * itself when it detects it is not on a GPU delegate.
 */
const headless = process.env.MIRROR_HEADLESS === '1';

export default defineConfig({
  testDir: './tests/camera',
  testMatch: /.*\.spec\.ts/,

  // These are GPU-bound and each holds a camera. Running them at once would
  // have them competing for the same hardware and reporting each other's
  // contention as a frame-rate failure.
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 90_000,
  // fullRunReporter fails a run that does not cover all six fixtures, because
  // this suite's pass count goes into commit messages and a filtered run reports
  // a smaller number in the same shape. CAM_PARTIAL=1 opts out for debugging.
  reporter: [['list'], ['./tests/camera/fullRunReporter.ts']],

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
          // Auto-grant the camera permission; there is nobody to click Allow.
          '--use-fake-ui-for-media-stream',
          '--use-fake-device-for-media-stream',
          `--use-file-for-fake-video-capture=${fixturePath(fixture)}`,
          // MediaPipe's GPU delegate needs a working WebGL2. Without these,
          // a headless run can silently land on a software path and the
          // performance numbers become fiction.
          '--ignore-gpu-blocklist',
          '--enable-gpu-rasterization',
          ...(headless ? ['--enable-unsafe-swiftshader'] : []),
        ],
      },
    },
  })),
});
