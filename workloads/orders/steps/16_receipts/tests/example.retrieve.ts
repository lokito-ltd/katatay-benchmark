import { check, expect } from '#benchmark';
import { read, mug } from '#helpers/shop.ts';
export const seed = true;
export default check(async request => {
  const order = await read(request, '/orders/example');
  expect(order).toMatchObject({id: 'example', status: 'draft', items: [mug(2)], totalCents: 2400});
});
