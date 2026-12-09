import { check } from '#benchmark';
import { mug, tea } from '#helpers/shop.ts';
import { basket, post } from '#helpers/actions.ts';
import { submitted } from '#helpers/warehouse.ts';

export default check(async request => {
  const parent = await submitted(request, [mug(), tea()]);
  await post(request, parent + '/ship', { items: [tea()] });
  await post(request, parent + '/split', { items: [mug(), tea()] }, 4);
  await basket(request, parent, 'submitted', [mug(), tea()], 1650);
  await post(request, parent + '/ship', { items: [mug()] });
  await post(request, parent + '/return', { items: [mug(), tea()] });
});
