import { check } from '#benchmark';
import { draft, mug, placed } from '#helpers/shop.ts';
import { post } from '#helpers/actions.ts';
import { child, submitted } from '#helpers/warehouse.ts';

export default check(async request => {
  const buyer = await draft(request, [mug()]);
  const parent = await submitted(request, [mug(2)]);
  const split = await child(request, parent + '/split', { items: [mug()] });
  await post(request, buyer + '/submit', {}, 4);
  await post(request, split + '/cancel');
  await placed(request, buyer);
  await post(request, parent + '/ship', { items: [mug()] });
});
