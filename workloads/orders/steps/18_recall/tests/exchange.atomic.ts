import { check } from '#benchmark';
import { draft, mug, placed, tea } from '#helpers/shop.ts';
import { basket, post } from '#helpers/actions.ts';
import { child, submitted } from '#helpers/warehouse.ts';

export default check(async request => {
  const buyer = await draft(request, [mug(2)]);
  const extra = await draft(request, [mug()]);
  const teaBuyer = await draft(request, [tea()]);
  const order = await submitted(request, [mug()]);
  const competitor = await submitted(request, [tea()]);
  await post(request, order + '/ship', { items: [mug()] });
  const exchange = { returnedItems: [mug()], replacementItems: [tea()] };
  await post(request, order + '/exchange', exchange, 4);
  await post(request, buyer + '/submit', {}, 4);
  await post(request, competitor + '/cancel');
  const replacement = await child(request, order + '/exchange', exchange);
  await basket(request, replacement, 'submitted', [tea()], 450);
  await post(request, order + '/return', { items: [mug()] }, 4);
  await post(request, teaBuyer + '/submit', {}, 4);
  await placed(request, buyer);
  await post(request, extra + '/submit', {}, 4);
  await post(request, replacement + '/ship', { items: [tea()] });
});
