import { expect, type Request } from '#benchmark';
import { read, type Item } from './shop.ts';

export async function post(request: Request, path: string, body = {}, expectedClass = 2) {
  const reply = await request('POST', path, body);
  expect(Math.floor(reply.status / 100), path).toBe(expectedClass);
}

export async function basket(request: Request, path: string, status: string, items: Item[], totalCents: number) {
  const order = await read(request, path);
  expect(order).toMatchObject({ status, totalCents });
  expect(order.items).toHaveLength(items.length);
  for (const item of items) expect(order.items).toContainEqual(expect.objectContaining(item));
}
