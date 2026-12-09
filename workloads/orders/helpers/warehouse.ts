import { expect, type Request } from '#benchmark';
import { draft, placed, type Item } from './shop.ts';

export function id(path: string) {
  return decodeURIComponent(path.slice('/orders/'.length));
}

export async function submitted(request: Request, items: Item[]) {
  const path = await draft(request, items);
  await placed(request, path);
  return path;
}

export async function identifier(request: Request, path: string, body: object, field: 'id' | 'returnId') {
  const reply = await request('POST', path, body);
  expect(Math.floor(reply.status / 100), path).toBe(2);
  const value = (reply.body as Record<string, unknown>)[field];
  expect(typeof value).toBe('string');
  expect(value).toBeTruthy();
  return encodeURIComponent(value as string);
}

export async function child(request: Request, path: string, body: object) {
  return '/orders/' + await identifier(request, path, body, 'id');
}

export async function repeatClear(request: Request, path: string) {
  const reply = await request('POST', path, {});
  expect([2, 4]).toContain(Math.floor(reply.status / 100));
}
