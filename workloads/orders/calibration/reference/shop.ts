import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

export type Item = {sku: string; quantity: number};
export type Order = {id: string; status: string; items: Item[]; totalCents: number};
export type Stock = Map<string, number>;
export type Action = (order: Order, stock: Stock) => number;
const catalogue: {sku:string; priceCents:number; stock:number}[] =
  JSON.parse(readFileSync(new URL('../catalogue.json', import.meta.url), 'utf8'));
const prices = new Map(catalogue.map(item => [item.sku, item.priceCents]));

export function shop(actions: Record<string, Action>) {
  const orders = new Map<string, Order>();
  orders.set('example', {id:'example', status:'draft', items:[{sku:'mug', quantity:2}], totalCents:2400});
  const stock = new Map(catalogue.map(item => [item.sku, item.stock]));
  return createServer(async (request, response) => {
    function reply(status: number, value: unknown) {
      response.writeHead(status, {'content-type':'application/json'});
      response.end(JSON.stringify(value));
    }
    const [,resource, id, action] = request.url!.split('/');
    if (resource !== 'orders') return reply(404, {});
    if (request.method === 'POST' && !id) {
      let body = '';
      for await (const chunk of request) body += chunk;
      const {items}: {items:Item[]} = JSON.parse(body);
      const totalCents = items.reduce((total, item) => total + prices.get(item.sku)! * item.quantity, 0);
      const order = {id:randomUUID(), status:'draft', items, totalCents};
      orders.set(order.id, order);
      return reply(201, {id:order.id});
    }
    const order = orders.get(id);
    if (!order) return reply(404, {});
    if (request.method === 'GET') return reply(200, order);
    const handler = actions[action];
    if (!handler) return reply(404, {});
    return reply(handler(order, stock), {status:order.status});
  });
}
