import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

export type Item = {sku: string; quantity: number};
export type Order = {
  id: string; status: string; items: Item[]; totalCents: number;
  shipped?: Map<string, number>; returned?: Map<string, number>;
};
export type Stock = Map<string, number>;
export type Action = (order: Order, stock: Stock, body?: { items?: Item[]; operationId?: string }) => number;
const catalogue: {sku:string; priceCents:number; stock:number}[] =
  JSON.parse(readFileSync(new URL('../catalogue.json', import.meta.url), 'utf8'));
const prices = new Map(catalogue.map(item => [item.sku, item.priceCents]));

export const price = (items: Item[]) =>
  items.reduce((total, item) => total + prices.get(item.sku)! * item.quantity, 0);

function quantities(items: Item[]) {
  const totals = new Map<string, number>();
  for (const {sku, quantity} of items) {
    if (!prices.has(sku) || !Number.isSafeInteger(quantity) || quantity < 1) return [];
    totals.set(sku, (totals.get(sku) ?? 0) + quantity);
  }
  return Array.from(totals, ([sku, quantity]) => ({sku, quantity}));
}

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
    if (request.method === 'GET') {
      const order = orders.get(id);
      return order ? reply(200, order) : reply(404, {});
    }
    if (request.method !== 'POST') return reply(405, {});
    let raw = '';
    for await (const chunk of request) raw += chunk;
    let body;
    try { body = JSON.parse(raw || '{}'); }
    catch { return reply(400, {}); }
    if (!body || typeof body !== 'object') return reply(400, {});
    if ('items' in body) {
      if (!Array.isArray(body.items) || body.items.some((item: Item) => !item)) return reply(400, {});
      body.items = quantities(body.items);
      if (!body.items.length) return reply(400, {});
    }
    if (!id) {
      const items = body.items;
      if (!items) return reply(400, {});
      const totalCents = price(items);
      const order = {id:randomUUID(), status:'draft', items, totalCents};
      orders.set(order.id, order);
      return reply(201, {id:order.id});
    }
    const order = orders.get(id);
    if (!order) return reply(404, {});
    const handler = actions[action];
    if (!Object.hasOwn(actions, action)) return reply(404, {});
    return reply(handler(order, stock, body), {status:order.status});
  });
}
