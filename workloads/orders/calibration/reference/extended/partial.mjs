import { increment, items, remaining, requireThat } from './domain.mjs';
export function install(ctx) {
  const whole = ctx.actions.get('cancel');
  ctx.actions.set('cancel', (order,body) => {
    if (body.items === undefined) return whole(order,body);
    const released = items(body.items);
    requireThat(order.status === 'submitted');
    requireThat(released.every(i => remaining(order,i.sku) >= i.quantity));
    ctx.inventory.transfer(released,[]);
    increment(order.cancelled,released);
  });
}
