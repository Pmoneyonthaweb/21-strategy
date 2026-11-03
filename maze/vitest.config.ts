import { defineConfig } from 'vitest/config';
// The maze project's own test suite (the app's suite stays src/tests/**): npx vitest run --config maze/vitest.config.ts
export default defineConfig({ test: { include: ['maze/tests/**/*.test.ts'], testTimeout: 120_000, fileParallelism: false } });
