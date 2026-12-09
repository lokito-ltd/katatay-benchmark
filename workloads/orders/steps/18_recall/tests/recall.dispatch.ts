import { check } from '#benchmark';
import { mug, tea } from '#helpers/shop.ts';
import { post } from '#helpers/actions.ts';
import { id, submitted } from '#helpers/warehouse.ts';

export default check(async request => {
  const a = await submitted(request, [tea()]);
  const b = await submitted(request, [mug()]);
  const batch = { shipments: [{ orderId: id(a), items: [tea()] }, { orderId: id(b), items: [mug()] }] };
  await post(request, '/warehouse/recalls/mug');
  await post(request, '/warehouse/dispatch', batch, 4);
  await post(request, '/warehouse/recalls/mug/lift');
  await post(request, '/warehouse/dispatch', batch);
});
