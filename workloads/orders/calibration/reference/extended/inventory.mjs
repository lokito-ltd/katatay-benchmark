import { increment, requireThat } from './domain.mjs';

export function install(ctx) {
  // After startup only this component holds a writable reference to sellable quantities.
  const stock = ctx.stock;
  delete ctx.stock;
  ctx.inventory = {
    canReserve: () => true,
    transfer(released, reserved) {
      const next = new Map(stock);
      increment(next,released);
      for (const {sku,quantity} of reserved) {
        const original = released.find(i => i.sku === sku)?.quantity ?? 0;
        requireThat(quantity <= original || this.canReserve(sku));
        requireThat(next.get(sku) >= quantity);
        next.set(sku,next.get(sku) - quantity);
      }
      for (const [sku,quantity] of next) stock.set(sku,quantity);
    },
  };
}
