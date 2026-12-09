import { adjusted, items, remaining, requireThat, setBasket } from './domain.mjs';
export function install(ctx) {
  ctx.actions.set('split', (order,body) => {
    const transfer = items(body.items);
    requireThat(order.status === 'submitted' && transfer.every(i => remaining(order,i.sku) >= i.quantity));
    setBasket(order, adjusted(order.items,transfer));
    return {id:ctx.create(transfer,'submitted').id};
  });
}
