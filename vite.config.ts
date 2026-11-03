/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Production build = index.html (the hosted client) ONLY. local.html (the research app with engines in the browser)
// is served by the dev server but is deliberately not a build input, so no engine code reaches dist/.
export default defineConfig({
  plugins: [react()],
  worker: {
    format: 'es',
  },
  build: {
    sourcemap: false,
    rollupOptions: { input: 'index.html' },
  },
  server: {
    proxy: {
      '/api': 'http://127.0.0.1:3000',
      '/healthz': 'http://127.0.0.1:3000',
      '/readyz': 'http://127.0.0.1:3000',
    },
  },
  test: {
    environment: 'node',
    include: ['src/tests/**/*.test.ts'],
    testTimeout: 60_000,
    // The latency benchmark measures wall-clock time; running test files in parallel
    // workers would make it contend for CPU with the heavy strategy/simulation tests.
    fileParallelism: false,
  },
});
