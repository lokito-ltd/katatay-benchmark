import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { expect, test } from 'vitest';
import { createShop } from '../src/service.ts';

test('a customer can fetch the example order', async () => {
  const shop = createShop().listen(0, '127.0.0.1');
  try {
    await once(shop, 'listening');
    const { port } = shop.address() as AddressInfo;
    const origin = 'http://127.0.0.1:' + port;
    expect((await fetch(origin + '/missing')).status).toBe(404);
    const response = await fetch(origin + '/orders/example');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      id: 'example', status: 'draft', items: [{ sku: 'mug', quantity: 2 }], totalCents: 2400,
    });
  } finally {
    await new Promise<void>((resolve, reject) => shop.close(error => error ? reject(error) : resolve()));
  }
});
