import type { Action } from './shop.ts';

export const submit: Action = (order, stock) => {
  if (order.status !== 'draft') return 409;
  if (order.items.some(item => stock.get(item.sku)! < item.quantity)) return 409;
  for (const item of order.items) stock.set(item.sku, stock.get(item.sku)! - item.quantity);
  order.status = 'submitted';
  return 200;
};
