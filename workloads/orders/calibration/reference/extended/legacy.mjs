import { submit } from './submit.ts';
import { amend } from './amend.ts';
import { cancel } from './cancel.ts';
import { returnItems } from './returns.ts';
import { items, requireThat } from './domain.mjs';

export function install(ctx) {
  for (const [name, action] of Object.entries({ submit, amend, cancel, return: returnItems })) {
    ctx.actions.set(name, (order,body) => {
      const payload = body.items ? {...body, items:items(body.items)} : body;
      requireThat(action(order,ctx.stock,payload) === 200);
    });
  }
}
