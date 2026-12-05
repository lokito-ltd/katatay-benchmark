import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: { include: ['workloads/farewell/private.spec.ts'], testTimeout: 120_000 },
});
