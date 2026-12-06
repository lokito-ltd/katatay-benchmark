import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    includeTaskLocation: true,
    coverage: { provider: 'v8', clean: true, include: ['src/**/*.ts'], reporter: ['lcov'] },
  },
});
