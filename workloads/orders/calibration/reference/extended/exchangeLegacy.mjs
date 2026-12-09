import { increment, items, requireThat, returnable } from './domain.mjs';
export function install(ctx) {
  ctx.actions.set('exchange', (order,body) => {
    const returned = items(body.returnedItems);
    const replacement = items(body.replacementItems);
    returnable(order,returned);
    const available = new Map(ctx.stock);
    increment(available,returned);
    requireThat(replacement.every(i => available.get(i.sku) >= i.quantity));
    for (const i of replacement) available.set(i.sku, available.get(i.sku) - i.quantity);
    for (const [sku,quantity] of available) ctx.stock.set(sku,quantity);
    increment(order.returned,returned);
    return {id:ctx.create(replacement,'submitted').id};
  });
}
