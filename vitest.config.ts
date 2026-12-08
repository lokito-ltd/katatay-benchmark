import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    include: ['tests/**/*.test.ts'],
    includeTaskLocation: true,
    coverage: {
      provider: 'v8',
      clean: true,
      include: ['src/**/*.ts'],
      reporter: ['lcov'],
    },
  },
});
