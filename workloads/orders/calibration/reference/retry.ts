import type { Action, Order } from './shop.ts';

// Each warehouse action owns its own record of successful operations.
export function allowRetries(action: Action): Action {
  const receipts = new WeakMap<Order, Set<string>>();
  return (order, stock, body) => {
    const key = body?.operationId;
    if (key === undefined) return action(order, stock, body);
    const completed = receipts.get(order) ?? new Set<string>();
    if (completed.has(key)) return 200;
    const status = action(order, stock, body);
    if (status === 200) {
      completed.add(key);
      receipts.set(order, completed);
    }
    return status;
  };
}
