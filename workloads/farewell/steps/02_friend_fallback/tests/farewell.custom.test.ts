import { check, expect } from '#benchmark';

export default check(async call => {
  expect(await call('farewell', 'Ada', 'See you')).toBe('See you, Ada!');
});
