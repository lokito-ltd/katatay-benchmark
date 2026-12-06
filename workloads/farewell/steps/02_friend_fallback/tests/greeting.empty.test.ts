import { check, expect } from '#benchmark';

export const seed = true;

export default check(async call => {
  expect(await call('greeting', '')).toBe('Hello, world!');
});
