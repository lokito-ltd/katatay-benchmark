import { price, type Action } from './shop.ts';

export const edit: Action = (order, _stock, body) => {
  if (order.status !== 'draft' || !body?.items) return 409;
  order.items = body.items;
  order.totalCents = price(body.items);
  return 200;
};
