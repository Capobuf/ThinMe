import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from 'vitest/config';

// Tests run against their own database next to the dev one; test/global-setup.ts recreates it.
const testDatabaseUrl = new URL(process.env.DATABASE_URL ?? '');
testDatabaseUrl.pathname = '/thinme_test';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['src/**/*.spec.ts', 'test/**/*.e2e-spec.ts'],
    // Tests connect straight to the app: no proxy to trust, whatever the dev stack sets.
    env: {
      DATABASE_URL: testDatabaseUrl.toString(),
      TRUST_PROXY: '',
      // Not the dev server's session on the shared broker.
      MQTT_CLIENT_ID: 'thinme-manager-test',
      // test/global-setup.ts writes a stand-in installer there.
      AGENT_DIST_DIR: join(tmpdir(), 'thinme-test-agent'),
      // test/assist.e2e-spec.ts plays guacd there.
      GUACD_HOST: '127.0.0.1',
      GUACD_PORT: '14822',
    },
    globalSetup: ['test/global-setup.ts'],
    // Test files share the database and the broker.
    fileParallelism: false,
  },
});
