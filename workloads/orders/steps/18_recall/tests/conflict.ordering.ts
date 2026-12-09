import { check } from '#benchmark';
import { mug, tea } from '#helpers/shop.ts';
import { post } from '#helpers/actions.ts';
import { submitted } from '#helpers/warehouse.ts';

export default check(async request => {
  const order = await submitted(request, [mug(), tea()]);
  for (const action of ['ship', 'return']) {
    const path = order + '/' + action;
    await post(request, path, { items: [tea(), mug()], operationId: 'both' });
    await post(request, path, { items: [mug(), tea()], operationId: 'both' });
  }
});
