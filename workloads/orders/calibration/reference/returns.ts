import type { Action } from './shop.ts';

export const returnItems: Action = (order, stock, body) => {
  if (!body?.items) return 409;
  const returned = order.returned ?? new Map<string, number>();
  for (const { sku, quantity } of body.items) {
    const eligible = (order.shipped?.get(sku) ?? 0) - (returned.get(sku) ?? 0);
    if (quantity > eligible) return 409;
  }
  for (const { sku, quantity } of body.items) {
    stock.set(sku, stock.get(sku)! + quantity);
    returned.set(sku, (returned.get(sku) ?? 0) + quantity);
  }
  order.returned = returned;
  return 200;
};
