import { expect, test } from 'vitest';
import { greeting } from '../../src/greeting.js';

test('greets a named visitor and falls back to world for an empty name', () => {
  expect(greeting('Ada')).toBe('Hello, Ada!');
  expect(greeting('')).toBe('Hello, world!');
});
