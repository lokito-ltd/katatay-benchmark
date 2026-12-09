import { check } from '#benchmark';
import { draft, mug, placed } from '#helpers/shop.ts';
import { post } from '#helpers/actions.ts';

export default check(async request => {
  const order = await draft(request, [mug(2)]);
  await placed(request, order);
  await post(request, order + '/ship', { items: [mug()] });
  await post(request, order + '/ship', { items: [mug(2)] }, 4);
  await post(request, order + '/ship', { items: [mug()] });
  await post(request, order + '/ship', { items: [mug()] }, 4);
});
