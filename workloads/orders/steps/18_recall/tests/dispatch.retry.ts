import { check } from '#benchmark';
import { mug, tea } from '#helpers/shop.ts';
import { post } from '#helpers/actions.ts';
import { id, submitted } from '#helpers/warehouse.ts';

export default check(async request => {
  const a = await submitted(request, [mug(2)]);
  const b = await submitted(request, [tea()]);
  const mugs = { orderId: id(a), items: [mug(2)] };
  const teaLine = { orderId: id(b), items: [tea()] };
  const batch = (shipments: typeof mugs[]) => ({ dispatchId: 'truck', shipments });
  await post(request, '/warehouse/dispatch', batch([mugs, { ...teaLine, items: [mug()] }]), 4);
  await post(request, '/warehouse/dispatch', batch([mugs, teaLine]));
  const one = { ...mugs, items: [mug()] };
  await post(request, '/warehouse/dispatch', batch([teaLine, one, one]));
  await post(request, '/warehouse/dispatch', batch([teaLine, one]), 4);
  await post(request, '/warehouse/dispatch', batch([mugs, teaLine]));
  await post(request, a + '/return', { items: [mug(2)] });
  await post(request, b + '/return', { items: [tea()] });
});
