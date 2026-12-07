import type { Action } from './shop.ts';

export const cancel: Action = (order, stock) => {
  if (order.status === 'cancelled') return 200;
  if (order.status !== 'submitted') return 409;
  for (const item of order.items) stock.set(item.sku, stock.get(item.sku)! + item.quantity);
  order.status = 'cancelled';
  return 200;
};
