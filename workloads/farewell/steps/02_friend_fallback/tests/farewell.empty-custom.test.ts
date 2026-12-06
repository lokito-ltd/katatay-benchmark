import { check, expect } from '#benchmark';

export default check(async call => {
  expect(await call('farewell', '', 'See you')).toBe('See you, friend!');
});
