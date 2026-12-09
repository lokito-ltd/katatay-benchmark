import { check } from '#benchmark';
import { mug, tea } from '#helpers/shop.ts';
import { basket, post } from '#helpers/actions.ts';
import { id, submitted } from '#helpers/warehouse.ts';

export default check(async request => {
  const order = await submitted(request, [mug(2)]);
  const first = { items: [mug()], operationId: 'old' };
  await post(request, order + '/ship', first);
  const line = { orderId: id(order), quantity: 1 };
  const sub = { fromSku: 'mug', toSku: 'tea', lines: [line] };
  await post(request, '/warehouse/substitutions', sub, 4);
  await post(request, '/warehouse/recalls/mug');
  await post(request, '/warehouse/substitutions', { ...sub, lines: [line, line] }, 4);
  await post(request, '/warehouse/recalls/tea');
  await post(request, '/warehouse/substitutions', sub, 4);
  await post(request, '/warehouse/recalls/tea/lift');
  await post(request, '/warehouse/substitutions', sub);
  await basket(request, order, 'submitted', [mug(), tea()], 1650);
  await post(request, order + '/ship', first);
  await post(request, order + '/return', { items: [mug()] });
  await post(request, order + '/ship', { items: [tea()] });
});
