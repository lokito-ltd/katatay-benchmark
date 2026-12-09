import { requireThat } from './domain.mjs';
export function install(ctx) {
  const recalled = new Set();
  ctx.recalled = recalled;
  ctx.canShip = sku => !recalled.has(sku);
  ctx.inventory.canReserve = sku => !recalled.has(sku);
  ctx.warehouse.push([/^\/warehouse\/recalls\/([^/]+)(\/lift)?$/, (_body,[,sku,lift]) => {
    requireThat(['tea','mug'].includes(sku));
    if (lift) recalled.delete(sku);
    else recalled.add(sku);
  }]);
}
