import { check } from '#benchmark';
import { draft, mug, placed, tea } from '#helpers/shop.ts';
import { post } from '#helpers/actions.ts';
import { submitted } from '#helpers/warehouse.ts';

export default check(async request => {
  const first = await draft(request, [mug()]);
  const extra = await draft(request, [mug()]);
  const order = await submitted(request, [mug(2), tea()]);
  await post(request, order + '/ship', { items: [mug()] });
  await post(request, order + '/cancel', { items: [mug()] });
  await placed(request, first);
  await post(request, extra + '/submit', {}, 4);
  await post(request, order + '/ship', { items: [tea()] });
  await post(request, order + '/cancel');
  await post(request, extra + '/submit', {}, 4);
  await post(request, order + '/return', { items: [mug(), tea()] });
});
