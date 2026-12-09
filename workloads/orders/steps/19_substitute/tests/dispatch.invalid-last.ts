import { check } from '#benchmark';
import { mug } from '#helpers/shop.ts';
import { post } from '#helpers/actions.ts';
import { child, id, submitted } from '#helpers/warehouse.ts';

export default check(async request => {
  const parent = await submitted(request, [mug(2)]);
  const split = await child(request, parent + '/split', { items: [mug()] });
  const good = { orderId: id(parent), items: [mug()] };
  const bad = { orderId: id(split), items: [mug(2)] };
  await post(request, '/warehouse/dispatch', { shipments: [good, bad] }, 4);
  await post(request, '/warehouse/dispatch', { shipments: [good, { ...bad, items: [mug()] }] });
  for (const order of [parent, split]) await post(request, order + '/return', { items: [mug()] });
});
