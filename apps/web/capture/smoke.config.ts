import { defineConfig } from '@playwright/test';
import capture from './playwright.config';

/**
 * The browser smoke test of the production build (`pnpm --filter @ariadne/web smoke`, a job of
 * `ci.yml`): the server, browser and window of the captures, but its own test files. It writes no
 * images; a failure keeps the trace in `test-results`.
 */
export default defineConfig({
  ...capture,
  testMatch: '**/*.smoke.ts',
  // Only a picture needs two device pixels for each CSS pixel.
  projects: capture.projects?.map((project) => ({
    ...project,
    use: { ...project.use, deviceScaleFactor: 1 },
  })),
});
