import { expect, test } from 'vitest';
import { greeting } from './greeting.ts';

test('greets a named visitor and uses world for an empty name', () => {
  expect(greeting('Ada')).toBe('Hello, Ada!');
  expect(greeting('')).toBe('Hello, world!');
});
