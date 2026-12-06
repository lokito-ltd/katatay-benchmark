import { check, expect } from '#benchmark';

export const version = 2;

export default check(async call => {
  expect(await call('farewell', '')).toBe('Goodbye, friend!');
});
