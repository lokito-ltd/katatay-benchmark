import { check } from '#benchmark';
import { mug, tea } from '#helpers/shop.ts';
import { post } from '#helpers/actions.ts';
import { child, submitted } from '#helpers/warehouse.ts';

export default check(async request => {
  const order = await submitted(request, [tea()]);
  await post(request, '/warehouse/recalls/mug');
  await post(request, order + '/amend', { items: [mug()] }, 4);
  await post(request, order + '/ship', { items: [tea()] });
  const swap = { returnedItems: [tea()], replacementItems: [mug()] };
  await post(request, order + '/exchange', swap, 4);
  await post(request, '/warehouse/recalls/mug/lift');
  await child(request, order + '/exchange', swap);
});
