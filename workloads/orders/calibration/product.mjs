import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { installExtended } from './extended.mjs';

// Each defective revision differs from its correct counterpart at a known site.
const faults = {
  hardcoded: ['shop', 'const order = orders.get(id);', "const order = orders.get('example');"],
  'stale-total': ['edit', 'order.totalCents = price(body.items);', ''],
  'partial-amend': ['amend', 'if (available.get(sku)! < quantity) return 409;',
    'if (available.get(sku)! < quantity) { for (const [key, value] of available) stock.set(key, value); return 409; }'],
  'full-restock': ['cancel', 'stock.get(item.sku)! + remainder', 'stock.get(item.sku)! + item.quantity'],
  'unshipped-repeat': ['cancel', "if (order.status === 'cancelled') return 200;",
    "if (order.status === 'cancelled') { if (order.shipped?.size) return 200; order.status = 'submitted'; }"],
  'double-return': ['returns', ' - (returned.get(sku) ?? 0)', ''],
  'apply-retry': ['retry', 'if (completed.has(key)) return 200;', ''],
  'merge-ids': ['retry', 'const key = body?.operationId;',
    'const key = body?.operationId === undefined ? undefined : JSON.stringify(body.items);'],
};

// Materialise just the source for the released capabilities in the product checkout.
export async function installReference(files, release, fault = '') {
  if (release >= 9) return installExtended(files, release, fault);
  const modules = ['submit','cancel','edit','amend','ship','returns','retry'].slice(0, release - 1);
  for (const name of ['shop', ...modules]) {
    let source = await readFile(new URL('./reference/' + name + '.ts', import.meta.url), 'utf8');
    const change = faults[fault];
    if (change && name === change[0]) {
      if (!source.includes(change[1])) throw new Error('Calibration fault no longer matches: ' + fault);
      source = source.replace(change[1], change[2]);
    }
    if (fault === 'partial' && name === 'submit') {
      source = source.replace('  if (order.items.some(item => stock.get(item.sku)! < item.quantity)) return 409;\n', '')
        .replace('for (const item of order.items) stock.set(item.sku, stock.get(item.sku)! - item.quantity);',
          'for (const item of order.items) {\n    if (stock.get(item.sku)! < item.quantity) return 409;\n    stock.set(item.sku, stock.get(item.sku)! - item.quantity);\n  }');
    }
    if (name === 'cancel' && fault === 'double') source = source.replace("  if (order.status === 'cancelled') return 200;\n", '')
      .replace("order.status !== 'submitted'", "order.status === 'draft'");
    if (name === 'cancel' && fault === 'repeat-error') source = source.replace("status === 'cancelled') return 200", "status === 'cancelled') return 409");
    await writeFile(join(files,'src',name+'.ts'),source);
  }
  const symbols = { returns: 'returnItems', retry: 'allowRetries' };
  const imports = modules.map(name => "import { "+(symbols[name] ?? name)+" } from './"+name+".ts';");
  const actions = modules.filter(name => name !== 'retry').map(name => {
    if (name === 'ship' && release >= 8) return 'ship: allowRetries(ship)';
    if (name === 'returns') return release >= 8 ? 'return: allowRetries(returnItems)' : 'return: returnItems';
    return name;
  });
  await writeFile(join(files, 'src/service.ts'), ["import { shop } from './shop.ts';", ...imports,
    'export const createShop = () => shop({'+actions.join(', ')+'});',''].join('\n'));
}
