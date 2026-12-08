import { price, type Action } from './shop.ts';

export const amend: Action = (order, stock, body) => {
  if (order.status !== 'submitted' || order.shipped?.size || !body?.items) return 409;
  const available = new Map(stock);
  for (const { sku, quantity } of order.items) available.set(sku, available.get(sku)! + quantity);
  for (const { sku, quantity } of body.items) {
    if (available.get(sku)! < quantity) return 409;
    available.set(sku, available.get(sku)! - quantity);
  }
  for (const [sku, remaining] of available) stock.set(sku, remaining);
  order.items = body.items;
  order.totalCents = price(body.items);
  return 200;
};
