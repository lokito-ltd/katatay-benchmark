import { check } from '#benchmark';
import { draft, mug, tea } from '#helpers/shop.ts';
import { basket, post } from '#helpers/actions.ts';

export default check(async request => {
  const order = await draft(request, [mug(2)]);
  await post(request, order + '/edit', { items: [tea()] });
  await basket(request, order, 'draft', [tea()], 450);
});
