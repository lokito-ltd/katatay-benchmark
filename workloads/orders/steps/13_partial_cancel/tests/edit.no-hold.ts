import { check } from '#benchmark';
import { draft, mug, placed, tea } from '#helpers/shop.ts';
import { post } from '#helpers/actions.ts';

export default check(async request => {
  const order = await draft(request, [mug(2)]);
  const buyer = await draft(request, [tea()]);
  await post(request, order + '/edit', { items: [tea()] });
  await placed(request, buyer);
  await post(request, order + '/submit', {}, 4);
  await post(request, order + '/edit', { items: [mug(2)] });
  await placed(request, order);
});
