/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  worker: {
    format: 'es',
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
