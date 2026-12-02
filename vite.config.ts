import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };

export default defineConfig({
  plugins: [react()], base: './', build: { outDir: 'dist/web' }, define: { __APP_VERSION__: JSON.stringify(version) },
});
