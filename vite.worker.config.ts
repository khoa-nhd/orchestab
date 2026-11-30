import { defineConfig } from 'vite';

/** One classic script per run; the mode names the entry: background or dirtyTracker. */
export default defineConfig(({ mode }) => ({
  publicDir: false,
  build: {
    outDir: 'dist/extension',
    emptyOutDir: false,
    lib: { entry: `src/extension/${mode}.ts`, formats: ['iife'], name: 'orchestab', fileName: () => `${mode}.js` },
  },
}));
