import { increment, items, remaining, requireThat, returnable, setBasket } from './domain.mjs';

export function install(ctx) {
  const {inventory,actions} = ctx;
  actions.set('submit', order => {
    requireThat(order.status === 'draft');
    inventory.transfer([],order.items);
    order.status = 'submitted';
  });
  actions.set('amend', (order,body) => {
    requireThat(order.status === 'submitted' && !order.shipped.size && !order.cancelled.size);
    const replacement = items(body.items);
    inventory.transfer(order.items,replacement);
    setBasket(order,replacement);
  });
  actions.set('cancel', order => {
    if (order.status === 'cancelled') return;
    requireThat(order.status === 'submitted');
    const released = order.items.map(({sku}) => ({sku,quantity:remaining(order,sku)}));
    inventory.transfer(released,[]);
    order.status = 'cancelled';
  });
  actions.set('return', (order,body) => {
    const returned = items(body.items);
    returnable(order,returned);
    inventory.transfer(returned,[]);
    increment(order.returned,returned);
  });
  actions.set('exchange', (order,body) => {
    const returned = items(body.returnedItems);
    const replacement = items(body.replacementItems);
    returnable(order,returned);
    requireThat(replacement.every(i => inventory.canReserve(i.sku)));
    inventory.transfer(returned,replacement);
    increment(order.returned,returned);
    return {id:ctx.create(replacement,'submitted').id};
  });
}
