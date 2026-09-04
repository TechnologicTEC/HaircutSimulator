import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    // Unit tests only. The camera fixture tests are Playwright specs and need a
    // real browser with a fake capture device — `npm run test:cam`.
    include: ['tests/**/*.test.ts'],
    exclude: ['tests/camera/**'],
  },
});
