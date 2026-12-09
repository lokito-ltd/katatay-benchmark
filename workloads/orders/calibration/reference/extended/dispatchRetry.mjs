import { replay } from './receipts.mjs';
import { shipmentGroups } from './dispatch.mjs';
export function install(ctx) {
  const receipts = new Map();
  const dispatch = ctx.dispatch;
  ctx.dispatch = body => {
    const groups = shipmentGroups(body.shipments).sort(([a],[b]) => a.localeCompare(b));
    return replay(receipts,body.dispatchId,JSON.stringify(groups),() => dispatch(body));
  };
}
