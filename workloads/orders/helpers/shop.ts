import { expect, type Request } from '#benchmark';

export const mug = (quantity = 1) => ({ sku: 'mug', quantity });
export const tea = () => ({ sku: 'tea', quantity: 1 });
export type Item = ReturnType<typeof mug>;

export async function draft(request: Request, items: Item[]) {
  const reply = await request('POST', '/orders', { items });
  expect(reply.status).toBeGreaterThanOrEqual(200);
  expect(reply.status).toBeLessThan(300);
  const id = (reply.body as { id: string }).id;
  expect(id).toBeDefined();
  return '/orders/' + encodeURIComponent(id);
}

export async function read(request: Request, path: string) {
  const reply = await request('GET', path);
  expect(reply.status).toBeGreaterThanOrEqual(200);
  expect(reply.status).toBeLessThan(300);
  return reply.body as { id: unknown; status: string; items: Item[]; totalCents: number };
}

export async function placed(request: Request, path: string) {
  const reply = await request('POST', path + '/submit', {});
  expect(reply.status).toBeGreaterThanOrEqual(200);
  expect(reply.status).toBeLessThan(300);
  expect(reply.body).toMatchObject({status: 'submitted'});
}
