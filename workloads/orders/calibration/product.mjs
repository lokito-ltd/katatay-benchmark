import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// Materialise just the source for the released capabilities in the product checkout.
export async function installReference(files, release, fault = '') {
  const actions = ['submit','cancel'].slice(0, release - 1);
  for (const name of ['shop', ...actions]) {
    let source = await readFile(new URL('./reference/' + name + '.ts', import.meta.url), 'utf8');
    if (fault === 'hardcoded' && name === 'shop') source = source.replace("orders.get(id)", "orders.get('example')");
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
  const imports = actions.map(name => "import { "+name+" } from './"+name+".ts';");
  await writeFile(join(files, 'src/service.ts'), ["import { shop } from './shop.ts';", ...imports,
    'export const createShop = () => shop({'+actions.join(', ')+'});',''].join('\n'));
}
