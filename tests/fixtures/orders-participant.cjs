// Deterministic development transport for locally rehearsing known releases.
const fs = require('node:fs');
const path = require('node:path');
exports.submit = (product, prompt) => {
  const releases = JSON.parse(fs.readFileSync(path.join(__dirname,'order-releases.json'),'utf8'));
  const index = releases.indexOf(prompt);
  if (index < 0) throw new Error('Unknown public release');
  const entries = fs.readdirSync(product,{recursive:true});
  if (entries.some(p=>p.startsWith('steps/') || p.startsWith('calibration/') || p.startsWith('providers/'))) {
    throw new Error('Private workload files visible');
  }
  fs.appendFileSync(path.join(__dirname,'order-prompts.jsonl'),JSON.stringify({prompt,index})+'\n');
  const faultFile = path.join(__dirname,'rehearsal-fault.json');
  const faults = fs.existsSync(faultFile) ? JSON.parse(fs.readFileSync(faultFile,'utf8')) : {};
  fs.copyFileSync(path.join(__dirname,'reference.mjs'),path.join(product,'src/orders.ts'));
  fs.writeFileSync(path.join(product,'src/revision.mjs'),'export const release = '+(index+1)+';\nexport const fault = '+JSON.stringify(faults[index+1] ?? '')+';\n');
};
