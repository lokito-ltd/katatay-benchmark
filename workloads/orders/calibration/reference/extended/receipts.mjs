import { items, requireThat } from './domain.mjs';

export function replay(receipts, key, fingerprint, perform) {
  if (key === undefined) return perform();
  requireThat(typeof key === 'string');
  const prior = receipts.get(key);
  if (prior) {
    requireThat(prior.fingerprint === fingerprint);
    return prior.result;
  }
  const result = perform();
  receipts.set(key, { fingerprint, result });
  return result;
}
export function install(ctx) {
  for (const action of ['ship','return']) {
    const handle = ctx.actions.get(action);
    const receipts = new Map();
    ctx.actions.set(action, (order,body) => {
      const key = body.operationId === undefined ? undefined : JSON.stringify([order.id,body.operationId]);
      const fingerprint = JSON.stringify([items(body.items),body.condition ?? null]);
      return replay(receipts,key,fingerprint,() => handle(order,body));
    });
  }
}
