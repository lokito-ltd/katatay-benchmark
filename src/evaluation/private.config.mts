import { fileURLToPath } from 'node:url';

export default {
  resolve: { alias: {
    '#benchmark': fileURLToPath(new URL('./private-test.ts', import.meta.url)),
    '#helpers': fileURLToPath(new URL('../../helpers', import.meta.url)),
  } },
  test: { include: ['suite.spec.ts'], testTimeout: 120_000 },
};
