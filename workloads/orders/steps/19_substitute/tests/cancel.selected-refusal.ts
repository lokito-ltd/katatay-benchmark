import { check } from '#benchmark';
import { draft, mug, placed, tea } from '#helpers/shop.ts';
import { post } from '#helpers/actions.ts';
import { submitted } from '#helpers/warehouse.ts';

export default check(async request => {
  const buyer = await draft(request, [mug()]);
  const order = await submitted(request, [mug(2), tea()]);
  await post(request, order + '/cancel', { items: [mug(), { sku: 'tea', quantity: 2 }] }, 4);
  await post(request, buyer + '/submit', {}, 4);
  await post(request, order + '/cancel', { items: [mug()] });
  await post(request, order + '/amend', { items: [mug(2)] }, 4);
  await placed(request, buyer);
  await post(request, order + '/ship', { items: [mug(), tea()] });
});
