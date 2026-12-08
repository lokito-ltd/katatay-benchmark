import type { Action } from './shop.ts';

export const ship: Action = (order, _stock, body) => {
  if (order.status !== 'submitted' || !body?.items) return 409;
  const shipped = order.shipped ?? new Map<string, number>();
  for (const { sku, quantity } of body.items) {
    const ordered = order.items.find(item => item.sku === sku)?.quantity ?? 0;
    if (quantity > ordered - (shipped.get(sku) ?? 0)) return 409;
  }
  for (const { sku, quantity } of body.items) shipped.set(sku, (shipped.get(sku) ?? 0) + quantity);
  order.shipped = shipped;
  return 200;
};
