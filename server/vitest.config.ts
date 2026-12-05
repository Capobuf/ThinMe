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
    env: { DATABASE_URL: testDatabaseUrl.toString(), TRUST_PROXY: '' },
    globalSetup: ['test/global-setup.ts'],
    // Test files share the database and the broker.
    fileParallelism: false,
  },
});
