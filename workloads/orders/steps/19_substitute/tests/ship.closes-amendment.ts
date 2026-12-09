import { check } from '#benchmark';
import { draft, mug, placed, tea } from '#helpers/shop.ts';
import { post } from '#helpers/actions.ts';

export default check(async request => {
  const order = await draft(request, [mug(2)]);
  const buyer = await draft(request, [mug()]);
  await placed(request, order);
  await post(request, order + '/ship', { items: [mug()] });
  await post(request, order + '/amend', { items: [tea()] }, 4);
  await post(request, buyer + '/submit', {}, 4);
  await post(request, order + '/ship', { items: [mug()] });
  await post(request, order + '/ship', { items: [mug()] }, 4);
});
