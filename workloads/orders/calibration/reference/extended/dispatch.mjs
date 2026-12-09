import { increment, items, remaining, requireThat } from './domain.mjs';

export function shipmentGroups(lines) {
  requireThat(Array.isArray(lines) && lines.length);
  const groups = new Map();
  for (const {orderId,items:requested} of lines) {
    const quantities = groups.get(orderId) ?? [];
    groups.set(orderId, [...quantities,...items(requested)]);
  }
  return Array.from(groups, ([id,lines]) => [id,items(lines)]);
}

export function install(ctx) {
  ctx.dispatch = body => {
    const groups = shipmentGroups(body.shipments);
    for (const [id,lines] of groups) {
      const order = ctx.orders.get(id);
      requireThat(order?.status === 'submitted' && lines.every(i => ctx.canShip(i.sku) && remaining(order,i.sku) >= i.quantity));
    }
    for (const [id,lines] of groups) increment(ctx.orders.get(id).shipped,lines);
  };
  ctx.warehouse.push([/^\/warehouse\/dispatch$/, body => ctx.dispatch(body)]);
}
