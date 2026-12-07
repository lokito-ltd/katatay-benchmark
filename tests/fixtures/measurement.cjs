// Simulate Docker's mount paths for known test products. Acceptance runs use the
// image's actual worker with the repository's locked Vitest, V8 and Stryker.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const image = 'sha256:measurement-fixture';
const dir = __dirname;

function build(context) {
  assert.equal(process.env.CLAUDE_CODE_OAUTH_TOKEN, undefined);
  assert.deepEqual(fs.readdirSync(context).sort(), ['Dockerfile', 'package-lock.json', 'package.json', 'run.mjs']);
  fs.copyFileSync(path.join(context, 'run.mjs'), path.join(dir, 'worker.mjs'));
  console.log(image);
}

function run(args) {
  assert.equal(process.env.CLAUDE_CODE_OAUTH_TOKEN, undefined);
  const stage = args.at(-1);
  assert.ok(['suite', 'mutation'].includes(stage));
  assert.deepEqual(args.slice(0, 12), ['run', '--rm', '--network=none', '--read-only', '--cap-drop=ALL',
    '--security-opt=no-new-privileges', '--user', 'node', '--env', 'HOME=/tmp', '--tmpfs', '/tmp:exec,mode=1777']);
  const [submission, ranges, tail] = [args[13], args[15], args.slice(16)];
  assert.deepEqual(tail, [image, stage]);
  assert.equal(args[12], '--mount');
  assert.equal(args[14], '--mount');
  const files = /^type=bind,src=(.+),dst=\/submission,readonly$/.exec(submission)[1];
  const rangesFile = /^type=bind,src=(.+),dst=\/ranges.json,readonly$/.exec(ranges)[1];
  assert.ok(!fs.existsSync(path.join(files, '.git')));
  const spec = path.join(dir, stage + '-response.json');
  if (fs.existsSync(spec)) {
    const reply = JSON.parse(fs.readFileSync(spec));
    console.error(reply.stderr);
    console.log(reply.stdout);
    process.exit(reply.code);
  }
  if (fs.existsSync(path.join(dir, 'real-measurement'))) {
    const sandbox = fs.mkdtempSync(path.join(dir, 'sandbox-'));
    const tools = process.env.FIXTURE_NODE_MODULES;
    const source = fs.readFileSync(path.join(dir, 'worker.mjs'), 'utf8')
      .replaceAll('/opt/dependencies/node_modules', tools)
      .replaceAll('/tmp/product', path.join(sandbox, 'product'))
      .replaceAll('/opt/measurement/node_modules', tools)
      .replaceAll('/tmp/evidence', path.join(sandbox, 'evidence'))
      .replaceAll('/ranges.json', rangesFile)
      .replaceAll('/submission', files);
    const worker = path.join(sandbox, 'run.mjs');
    fs.writeFileSync(worker, source);
    fs.symlinkSync(tools, path.join(sandbox, 'node_modules'));
    const result = spawnSync(process.execPath, [worker, stage], { encoding: 'utf8', cwd: sandbox,
      env: { PATH: process.env.PATH, HOME: sandbox, TMPDIR: sandbox } });
    if (result.error) throw result.error;
    process.stderr.write(result.stderr);
    process.stdout.write(result.stdout.replaceAll(path.join(sandbox, 'product'), '/tmp/product'));
    process.exit(result.status ?? 1);
  }
  // Transport-only tests need a successful measurement without running nested tools.
  const coverage = {};
  for (const { file } of JSON.parse(fs.readFileSync(rangesFile))) {
    coverage['/tmp/product/' + file] = { statementMap: {}, s: {}, branchMap: {}, b: {} };
  }
  console.log(JSON.stringify({ exitCode: 0, stdout: '', stderr: '', coverage,
    suite: { numTotalTests: 1, numPassedTests: 1, numFailedTests: 0, numPendingTests: 0,
      numTodoTests: 0, numFailedTestSuites: 0, testResults: [] }, mutation: { files: {} } }));
}

module.exports = { image, build, run };
