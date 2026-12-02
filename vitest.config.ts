import { readFileSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };

export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify(version) },
  test: {
    projects: [
      { test: { name: 'unit', include: ['tests/unit/**/*.test.ts?(x)'], environment: 'node' } },
      { test: { name: 'ui', include: ['tests/ui/**/*.test.ts?(x)'], environment: 'jsdom', setupFiles: ['tests/ui/setup.ts'], testTimeout: 20_000 } },
    ],
  },
});
