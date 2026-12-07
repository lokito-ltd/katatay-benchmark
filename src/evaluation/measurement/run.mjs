// This process runs only in a disposable offline container. Return reports over
// stdout so that participant processes need no writable mount on the host.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { escape } from 'minimatch';

const product = '/tmp/product';
const tools = '/opt/measurement/node_modules';
cpSync('/submission', product, { recursive: true, verbatimSymlinks: true });
process.chdir(product);
if (!existsSync('node_modules')) symlinkSync('/opt/dependencies/node_modules', 'node_modules', 'dir');
mkdirSync('/tmp/evidence');
const report = name => {
  const file = '/tmp/evidence/' + name;
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
};

const ranges = JSON.parse(readFileSync('/ranges.json', 'utf8'));
const stage = process.argv[2];
let args;
if (stage === 'suite') {
  args = [tools + '/vitest/vitest.mjs', 'run', '--passWithNoTests', '--reporter=json',
    '--outputFile=/tmp/evidence/tests.json', '--coverage.enabled', '--coverage.provider=v8',
    '--coverage.reportOnFailure', ...Array.from(new Set(ranges.map(r => '--coverage.include=' + escape(r.file)))),
    '--coverage.reporter=json', '--coverage.reportsDirectory=/tmp/evidence/coverage'];
} else {
  const mutate = ranges.map(({file, start, end}) => escape(file) + ':' + start + '-' + end);
  const config = '/tmp/evidence/stryker.json';
  // A fresh Vitest process per mutant also avoids reusing its collection state.
  writeFileSync(config, JSON.stringify({ mutate, testRunner: 'command',
    commandRunner: { command: 'node /opt/measurement/node_modules/vitest/vitest.mjs run' },
    reporters: ['json'], jsonReporter: {fileName: '/tmp/evidence/mutation.json'},
    packageManager: 'npm', concurrency: 1, coverageAnalysis: 'off',
    thresholds: { break: null }, cleanTempDir: true }));
  args = [tools + '/@stryker-mutator/core/bin/stryker.js', 'run', config];
}

const child = spawnSync(process.execPath, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
if (child.error) throw child.error;
if (child.signal) throw new Error('Measurement process stopped by ' + child.signal);
console.log(JSON.stringify({ exitCode: child.status, stdout: child.stdout, stderr: child.stderr,
  suite: report('tests.json'), coverage: report('coverage/coverage-final.json'), mutation: report('mutation.json') }));
