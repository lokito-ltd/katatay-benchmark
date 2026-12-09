import { check } from '#benchmark';
import { draft, mug, placed, tea } from '#helpers/shop.ts';
import { basket, post } from '#helpers/actions.ts';

export default check(async request => {
  const order = await draft(request, [mug(2)]);
  const first = await draft(request, [mug()]);
  const second = await draft(request, [mug()]);
  const teaBuyer = await draft(request, [tea()]);
  await placed(request, order);
  await post(request, order + '/amend', { items: [mug(), tea()] });
  await basket(request, order, 'submitted', [mug(), tea()], 1650);
  await placed(request, first);
  await post(request, second + '/submit', {}, 4);
  await post(request, teaBuyer + '/submit', {}, 4);
});
