import type { Action } from './shop.ts';

export const cancel: Action = (order, stock) => {
  if (order.status === 'cancelled') return 200;
  if (order.status !== 'submitted') return 409;
  for (const item of order.items) {
    const remainder = item.quantity - (order.shipped?.get(item.sku) ?? 0);
    stock.set(item.sku, stock.get(item.sku)! + remainder);
  }
  order.status = 'cancelled';
  return 200;
};
