/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { historyStorePlugin } from './server/historyStore';

export default defineConfig({
  // The disk history store (server/historyStore.ts): the durable copy of game history, shared by every browser and
  // launch. Never in the test runner – tests use their own temporary directories.
  plugins: [react(), ...(process.env.VITEST ? [] : [historyStorePlugin()])],
  // A FIXED address. Browser storage belongs to one origin: if Vite silently moved to 5174 because 5173 was busy, the
  // app would open with an empty history. strictPort makes a busy port an error instead (npm run app explains it).
  server: { host: 'localhost', port: 5173, strictPort: true },
  preview: { host: 'localhost', port: 4173, strictPort: true },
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
