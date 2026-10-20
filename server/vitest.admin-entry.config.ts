// Local verification configuration: skips the PostgreSQL global setup for these isolated tests.
import { defineConfig } from 'vite';
export default defineConfig({ test: { environment: 'node', include: ['server/test/config.test.ts', 'server/test/adminRouting.test.ts', 'server/test/privateAdmin.test.ts'] } });
