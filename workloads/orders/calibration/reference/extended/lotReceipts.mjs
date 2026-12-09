import { items, requireThat } from './domain.mjs';

// The warehouse initially kept a separate receipt for returns because a damaged
// lot's identifier must be delivered again even when all units are exhausted.
export function install(ctx) {
  const receive = ctx.actions.get('return');
  const lotsByOrder = new Map();
  ctx.actions.set('return', (order,body) => {
    if (body.operationId === undefined) return receive(order,body);
    const key = JSON.stringify([order.id,body.operationId]);
    const signature = JSON.stringify([items(body.items),body.condition ?? null]);
    const receipt = lotsByOrder.get(key);
    if (receipt) {
      requireThat(receipt.signature === signature);
      return receipt.response;
    }
    const response = receive(order,body);
    lotsByOrder.set(key,{signature,response});
    return response;
  });
}
