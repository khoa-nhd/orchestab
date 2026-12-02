import { defineConfig } from '@playwright/test';

// A dozen Chromium launches at once starve each other on a busy machine and time out in set-up: a few workers only.
// The release test rebuilds dist/, which every other test loads, so it runs after them.
export default defineConfig({
  testDir: 'tests/e2e', timeout: 30000, reporter: 'list', workers: 4,
  projects: [
    { name: 'app', testIgnore: 'release.spec.ts' },
    { name: 'release', testMatch: 'release.spec.ts', dependencies: ['app'] },
  ],
});
