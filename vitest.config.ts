import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // `frontend/vben-admin` is a self-contained upstream worktree with its
    // own Vite/Vitest configuration and browser environment. The payment
    // service suite must execute only its own PostgreSQL-backed tests.
    include: ['test/**/*.spec.ts'],
    // A PostgreSQL advisory lock prevents a second Vitest process from
    // interleaving destructive fixture cleanup against the same test data.
    globalSetup: ['./test/vitest.global-setup.ts'],
    // The operations-console integration suites deliberately use one isolated
    // PostgreSQL database, so test files must not truncate it concurrently.
    fileParallelism: false,
    // Each spec receives an isolated Vitest worker. Individual tests still
    // restore every process.env value they override during their lifecycle.
    isolate: true,
  },
});
