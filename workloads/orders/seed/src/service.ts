import { createServer } from 'node:http';

export function createShop() {
  return createServer((request, response) => {
    if (request.method === 'GET' && request.url === '/orders/example') {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({
        id: 'example', status: 'draft', items: [{ sku: 'mug', quantity: 2 }], totalCents: 2400,
      }));
      return;
    }
    response.writeHead(404).end();
  });
}
