import { appendFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { installReference } from '../../workloads/orders/calibration/product.mjs';

export function releaseNumber(prompt) {
  if (prompt.startsWith('The shop only shows')) return 1;
  if (prompt.startsWith('Let customers place')) return 2;
  if (prompt.startsWith('Customers sometimes change')) return 3;
  throw new Error('Unexpected release request');
}
export async function implement(dir, release, fault) {
  await installReference(dir, release, fault);
  await appendFile(join(dir,'README.md'), '\nRelease ' + release + ' supports ' + ['drafts','submission','cancellation'][release-1] + '.\n');
}
export async function improve(dir, release) {
  const base = `import { expect, test } from 'vitest';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { createShop } from '../src/service.ts';

test('release ${release} storefront behaviour', async () => {
  const server = createShop().listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
    const post = (path: string, body = {}) => fetch(base + path, {method:'POST', body:JSON.stringify(body)});
    const items = [{sku:'tea', quantity:1}];
    const {id} = await (await post('/orders', {items})).json() as {id:string};
    const path = '/orders/' + encodeURIComponent(id);
    expect(await (await fetch(base + path)).json()).toMatchObject({id,items,totalCents:450,status:'draft'});
    expect((await fetch(base + '/orders/missing')).status).toBe(404);
    expect((await post(path + '/unknown')).status).toBe(404);`;
  const submit = `
    expect((await post(path + '/submit')).status).toBe(200);
    expect((await post(path + '/submit')).status).toBe(409);
    const {id:second} = await (await post('/orders', {items})).json() as {id:string};
    const other = '/orders/' + second;
    expect((await post(other + '/submit')).status).toBe(409);`;
  const cancel = `
    expect((await post(other + '/cancel')).status).toBe(409);
    expect((await post(path + '/cancel')).status).toBe(200);
    expect((await post(path + '/cancel')).status).toBe(200);
    expect((await post(other + '/submit')).status).toBe(200);`;
  await writeFile(join(dir,'tests','release-' + release + '.test.ts'), base + (release >= 2 ? submit : '') + (release >= 3 ? cancel : '') + `
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});
`);
}
