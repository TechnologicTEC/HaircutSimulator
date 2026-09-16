import { defineConfig } from '@playwright/test';
import { LOCAL_CLIPS, clipPath } from './tests/local/clip';

/**
 * On-demand webcam clips: `npm run test:cam:local`.
 *
 * A SEPARATE CONFIG ON PURPOSE. The standing suite's config has
 * `testDir: './tests/camera'` and builds its projects from `FIXTURES`, so
 * nothing here can reach it: these clips are not in `FIXTURES`, this spec is not
 * under `tests/camera/`, and `fullRunReporter` is not loaded. Run
 * `npm run test:cam` and the result is exactly what it was before these
 * existed -- six fixtures, same count, same meaning.
 *
 * No `fullRunReporter` here, and that is not an oversight. Its job is to stop a
 * filtered run reporting a smaller number in the same shape as a full one,
 * because the standing suite's pass count goes into commit messages. These clips
 * are a developer check on one machine; a single-clip run is the normal case
 * rather than a trap, and no count from here belongs in a commit message.
 *
 * Per clip:
 *   npm run test:cam:local -- --project=static
 *   npm run test:cam:local -- --project=motion
 */
const headless = process.env.MIRROR_HEADLESS === '1';

export default defineConfig({
  testDir: './tests/local',
  testMatch: /.*\.spec\.ts/,

  // Same reason as the standing suite: these are GPU-bound and each holds a
  // camera, so overlapping them would have them reporting each other's
  // contention.
  fullyParallel: false,
  workers: 1,
  retries: 0,
  // Longer than the standing suite's 90s. These files are 6.7x the size and
  // Chrome reads the whole thing for fake capture.
  timeout: 150_000,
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

  projects: LOCAL_CLIPS.map((clip) => ({
    name: clip.name,
    use: {
      launchOptions: {
        args: [
          '--use-fake-ui-for-media-stream',
          '--use-fake-device-for-media-stream',
          `--use-file-for-fake-video-capture=${clipPath(clip)}`,
          '--ignore-gpu-blocklist',
          '--enable-gpu-rasterization',
          ...(headless ? ['--enable-unsafe-swiftshader'] : []),
        ],
      },
    },
  })),
});
