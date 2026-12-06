import { check, expect } from '#benchmark';

export default check(async call => {
  expect(await call('farewell', 'Ada')).toBe('Goodbye, Ada!');
});
