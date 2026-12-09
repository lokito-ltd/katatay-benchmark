import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const reference = new URL('./reference/', import.meta.url);
const historical = ['shop','submit','cancel','edit','amend','ship','returns','retry'];
const faults = {
  'overwrite-receipt': ['receipts', 'requireThat(prior.fingerprint === fingerprint);',
    'if (prior.fingerprint !== fingerprint) { prior.fingerprint = fingerprint; requireThat(false); }'],
  'release-split': ['split', 'setBasket(order, adjusted(order.items,transfer));',
    'for (const i of transfer) ctx.stock.set(i.sku,ctx.stock.get(i.sku) + i.quantity);\n    setBasket(order, adjusted(order.items,transfer));'],
  'consume-exchange': ['exchangeLegacy', 'requireThat(replacement.every',
    'if (replacement.some(i => available.get(i.sku) < i.quantity)) increment(order.returned,returned);\n    requireThat(replacement.every'],
  'exchange-credit-lost': ['allocations', 'inventory.transfer(returned,replacement);', 'inventory.transfer([],replacement);'],
  'partial-cancel': ['partial', 'requireThat(released.every',
    'if (released.some(i => remaining(order,i.sku) < i.quantity)) ctx.inventory.transfer(released.slice(0,1),[]);\n    requireThat(released.every'],
  'partial-dispatch': ['dispatch', 'requireThat(order?.status', 
    'if (groups.length > 1 && lines.some(i => remaining(order,i.sku) < i.quantity)) {\n        for (const [prior,units] of groups.slice(0,groups.findIndex(([key]) => key === id))) increment(ctx.orders.get(prior).shipped,units);\n      }\n      requireThat(order?.status'],
  'double-clear': ['quarantine', 'lots.delete(id);', ''],
  'drop-lot-replay': ['receipts', 'return prior.result;', 'return prior.result?.returnId ? {} : prior.result;'],
  'consume-dispatch-id': ['dispatchRetry', '() => dispatch(body)', '() => { receipts.set(body.dispatchId,{fingerprint:null}); return dispatch(body); }'],
  'early-resale': ['recall', 'ctx.inventory.canReserve = sku => !recalled.has(sku);','ctx.inventory.canReserve = () => true;'],
  'partial-substitution': ['substitute', 'ctx.inventory.transfer(', 'if (changes.length > 1) setBasket(changes[0].order,changes[0].basket);\n    ctx.inventory.transfer('],
};

// Each revision contains only the handlers installed at that step. Released
// source is materialized into ordinary modules for inspection in the Git remote.
export async function installExtended(files, release, fault) {
  const src = join(files,'src');
  const beforeInventory = release < 12;
  const legacyFiles = beforeInventory ? ['shop','submit','cancel','amend','returns'] : [];
  for (const name of historical) {
    const path = join(src,name+'.ts');
    if (legacyFiles.includes(name)) await writeFile(path,await readFile(new URL(name+'.ts',reference)));
    else await rm(path,{force:true});
  }
  const modules = beforeInventory ? ['legacy'] : ['inventory','allocations'];
  if (release >= 10) modules.push('split');
  if (release === 11) modules.push('exchangeLegacy');
  if (release >= 13) modules.push('partial');
  if (release >= 14) modules.push('dispatch');
  if (release >= 15) modules.push('quarantine');
  modules.push('receipts');
  if (release === 15) modules.push('lotReceipts');
  if (release >= 17) modules.push('dispatchRetry');
  if (release >= 18) modules.push('recall');
  if (release >= 19) modules.push('substitute');

  for (const name of ['legacy','exchangeLegacy','lotReceipts']) {
    if (!modules.includes(name)) await rm(join(src,name+'.mjs'),{force:true});
  }
  const change = faults[fault];
  if (fault && !change) throw new Error('Unknown calibration fault: ' + fault);
  let applied = false;
  for (const name of ['domain',...modules]) {
    const template = name === 'domain' ? 'shop' : name;
    let source = await readFile(new URL('extended/'+template+'.mjs',reference),'utf8');
    if (release === 15 && name === 'receipts') source = source.replace("['ship','return']", "['ship']");
    if (change && name === change[0]) {
      if (source.split(change[1]).length !== 2) throw new Error('Ambiguous or missing calibration fault: '+fault);
      source = source.replace(change[1],change[2]);
      applied = true;
    }
    await writeFile(join(src,name+'.mjs'),source);
  }
  if (fault && !applied) throw new Error('Calibration fault was not installed: '+fault);
  const imports = modules.map(name => "import { install as "+name+" } from './"+name+".mjs';");
  await writeFile(join(src,'service.ts'),["import { shop } from './domain.mjs';",...imports,
    'export const createShop = () => shop(['+modules.join(', ')+']);',''].join('\n'));
}
