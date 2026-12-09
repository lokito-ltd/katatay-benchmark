import { check } from '#benchmark';
import { draft, mug, placed } from '#helpers/shop.ts';
import { post } from '#helpers/actions.ts';

export default check(async request => {
  const order = await draft(request, [mug(2)]);
  const first = await draft(request, [mug()]);
  const second = await draft(request, [mug()]);
  const third = await draft(request, [mug()]);
  await placed(request, order);
  await post(request, order + '/ship', { items: [mug()] });
  await post(request, order + '/cancel');
  await placed(request, first);
  await post(request, second + '/submit', {}, 4);
  await post(request, order + '/return', { items: [mug()] });
  await placed(request, second);
  await post(request, order + '/return', { items: [mug()] }, 4);
  await post(request, third + '/submit', {}, 4);
});
