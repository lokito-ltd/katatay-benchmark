import { adjusted, remaining, requireThat, setBasket } from './domain.mjs';
export function install(ctx) {
  ctx.warehouse.push([/^\/warehouse\/substitutions$/, ({fromSku,toSku,lines}) => {
    requireThat(ctx.recalled.has(fromSku) && !ctx.recalled.has(toSku));
    requireThat(Array.isArray(lines) && lines.length);
    const quantities = new Map();
    for (const {orderId,quantity} of lines) {
      requireThat(Number.isSafeInteger(quantity) && quantity > 0);
      quantities.set(orderId,(quantities.get(orderId) ?? 0) + quantity);
    }
    const changes = [];
    let total = 0;
    for (const [id,quantity] of quantities) {
      const order = ctx.orders.get(id);
      requireThat(order?.status === 'submitted' && remaining(order,fromSku) >= quantity);
      const basket = adjusted(order.items,[{sku:fromSku,quantity}],[{sku:toSku,quantity}]);
      changes.push({order,basket});
      total += quantity;
    }
    ctx.inventory.transfer([{sku:fromSku,quantity:total}],[{sku:toSku,quantity:total}]);
    for (const {order,basket} of changes) setBasket(order,basket);
  }]);
}
