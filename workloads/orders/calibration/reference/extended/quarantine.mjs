import { randomUUID } from 'node:crypto';
import { increment, items, requireThat, returnable } from './domain.mjs';
export function install(ctx) {
  const lots = new Map();
  const ordinary = ctx.actions.get('return');
  ctx.actions.set('return', (order,body) => {
    if (body.condition !== 'damaged') return ordinary(order,body);
    const units = items(body.items);
    returnable(order,units);
    increment(order.returned,units);
    const returnId = randomUUID();
    lots.set(returnId,units);
    return {returnId};
  });
  ctx.warehouse.push([/^\/warehouse\/returns\/([^/]+)\/clear$/, (_body,[,id]) => {
    const units = lots.get(id);
    requireThat(units);
    ctx.inventory.transfer(units,[]);
    lots.delete(id);
  }]);
}
