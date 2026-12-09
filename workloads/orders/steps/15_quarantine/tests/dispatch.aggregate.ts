import { check } from '#benchmark';
import { mug } from '#helpers/shop.ts';
import { post } from '#helpers/actions.ts';
import { id, submitted } from '#helpers/warehouse.ts';

export default check(async request => {
  const order = await submitted(request, [mug(2)]);
  const line = { orderId: id(order), items: [mug()] };
  await post(request, '/warehouse/dispatch', { shipments: [line, line, line] }, 4);
  await post(request, '/warehouse/dispatch', { shipments: [line, line] });
  await post(request, order + '/return', { items: [mug(2)] });
});
