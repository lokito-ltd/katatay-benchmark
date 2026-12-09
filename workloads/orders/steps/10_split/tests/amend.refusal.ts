import { check } from '#benchmark';
import { draft, mug, placed, tea } from '#helpers/shop.ts';
import { basket, post } from '#helpers/actions.ts';

export default check(async request => {
  const order = await draft(request, [mug(2)]);
  const teaBuyer = await draft(request, [tea()]);
  const one = await draft(request, [mug()]);
  const both = await draft(request, [mug(2)]);
  await placed(request, order);
  await placed(request, teaBuyer);
  await post(request, order + '/amend', { items: [mug(), tea()] }, 4);
  await basket(request, order, 'submitted', [mug(2)], 2400);
  await post(request, one + '/submit', {}, 4);
  await post(request, order + '/cancel');
  await placed(request, both);
  await post(request, one + '/submit', {}, 4);
});
