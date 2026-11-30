import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'unit', include: ['tests/unit/**/*.test.ts?(x)'], environment: 'node' } },
      { test: { name: 'ui', include: ['tests/ui/**/*.test.ts?(x)'], environment: 'jsdom', setupFiles: ['tests/ui/setup.ts'], testTimeout: 20_000 } },
    ],
  },
});
