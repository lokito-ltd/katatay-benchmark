import { defineConfig, mergeConfig } from 'vitest/config';
import config from './vitest.config.js';

export default mergeConfig(config, defineConfig({
  test: { exclude: ['tests/slow/**'], globalSetup: ['./tests/support/pinned-seed.ts'] },
}));
