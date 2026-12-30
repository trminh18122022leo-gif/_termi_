import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/real-env/**/*.test.ts'],
    environment: 'node',
    globals: false,
    testTimeout: 120000,
    hookTimeout: 120000,
    fileParallelism: false,
    sequence: {
      concurrent: false,
    },
  },
});
