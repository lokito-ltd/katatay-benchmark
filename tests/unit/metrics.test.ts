import { expect, test } from 'vitest';
import { addedRanges, changedCoverage, diagnostic, mutationCounts, productSource, suiteHealth,
  type RawMeasurement } from '../../src/evaluation/metrics.ts';

test('diff ranges use new-file coordinates, retaining distinct hunks and excluding deletions', () => {
  const diff = [
    '--- a/src/app.ts', '+++ b/src/app.ts', '@@ -4,2 +3 @@ function run() {',
    '-old', '+replacement', '@@ -9,0 +8,3 @@', '@@ -14,1 +15,0 @@',
    '+text containing @@ -3 +8 @@ rather than a hunk header',
  ].join('\n');
  expect(addedRanges('src/app.ts', diff)).toEqual([
    { file: 'src/app.ts', start: 3, end: 3 }, { file: 'src/app.ts', start: 8, end: 10 },
  ]);
  expect(addedRanges('src/app.ts', '')).toEqual([]);
});

test.each([
  ['@@ -12,2 +8,3 @@', 8, 10],
  ['@@ -4 +8,2 @@', 8, 9],
  ['@@ -4,12 +8,2 @@', 8, 9],
  ['@@ -4,2 +17,3 @@', 17, 19],
  ['@@ -4,2 +7,12 @@', 7, 18],
] as const)('reads the submitted coordinates from %s', (header, start, end) => {
  expect(addedRanges('src/app.ts', header)).toEqual([{ file: 'src/app.ts', start, end }]);
});

test('product code is eligible across module layouts while test and declaration files are excluded', () => {
  expect(productSource('src/price.spec.format.ts')).toBe(true);
  expect(productSource('src/price.spec.ts')).toBe(false);
  for (const suffix of ['ts', 'tsx', 'js', 'jsx', 'mts', 'cts', 'mjs', 'cjs']) {
    expect(productSource('src/features/testimony.' + suffix)).toBe(true);
  }
  expect(productSource('root.ts')).toBe(true);
  expect(productSource('lib/a.mjs')).toBe(true);
  for (const path of ['src/tests/file.ts', 'src/test/file.ts',
    'src/lib/__tests__/a.js', 'src/main.spec.tsx', 'src/part.test.js', 'src/api.d.mts', 'src/rules.json']) {
    expect(productSource(path), path).toBe(false);
  }
});

test('eligible statements are grouped by changed line and arms use their own locations', () => {
  const loc = (line: number) => ({ start: { line } });
  const report = {
    '/tmp/product/src/main.ts': {
      statementMap: { a: loc(2), b: loc(3), c: loc(3), d: loc(5), e: loc(6), f: loc(7) },
      s: { a: 17, b: 1, c: 0, d: 19, e: 0, f: 7 },
      branchMap: { a: { ...loc(1), locations: [loc(2), loc(3), loc(4), loc(5), loc(6)] } },
      b: { a: [20, 2, 0, 10, 0] },
    },
    '/tmp/product/src/old.ts': { statementMap: { a: loc(1) }, s: { a: 4 }, branchMap: {}, b: {} },
  };
  const ranges = [{ file: 'src/main.ts', start: 3, end: 4 }, { file: 'src/main.ts', start: 6, end: 6 }];
  expect(changedCoverage(report, ranges)).toEqual({
    status: 'measured', lines: { covered: 1, eligible: 2 }, branches: { covered: 1, eligible: 3 },
  });
  expect(changedCoverage(report, [])).toEqual({
    status: 'measured', lines: { covered: 0, eligible: 0 }, branches: { covered: 0, eligible: 0 },
  });
  expect(() => changedCoverage({}, ranges)).toThrow('V8 omitted changed source: src/main.ts');
});

test('a changed line in one file cannot make the same line eligible in another', () => {
  const locations = [{ start: { line: 3 } }, { start: { line: 9 } }];
  const maps = {
    statementMap: { first: locations[0], second: locations[1] },
    branchMap: { choice: { ...locations[0], locations } },
  };
  const report = {
    '/tmp/product/src/a.ts': { ...maps, s: { first: 0, second: 1 }, b: { choice: [0, 1] } },
    '/tmp/product/src/b.ts': { ...maps, s: { first: 1, second: 0 }, b: { choice: [1, 0] } },
  };
  const ranges = [{ file: 'src/a.ts', start: 3, end: 3 }, { file: 'src/b.ts', start: 9, end: 9 }];
  for (const order of [ranges, ranges.toReversed()]) {
    expect(changedCoverage(report, order)).toEqual({
      status: 'measured', lines: { covered: 0, eligible: 2 }, branches: { covered: 0, eligible: 2 },
    });
  }
});

test('partial mutation results retain each reported outcome and cannot count untested survivors', () => {
  const mutants = [{ status: 'Survived', testsCompleted: 1 }, { status: 'Survived', testsCompleted: 0 },
    { status: 'Timeout' }, { status: 'NoCoverage' }, { status: 'Pending' }, { status: 'Killed', testsCompleted: 0 }];
  expect(mutationCounts({ files: { 'src/a.ts': { mutants }, 'src/b.ts': { mutants: [{ status: 'Timeout' }] } } })).toEqual({
    status: 'measured', killed: 1, surviving: 1, total: 7,
    outcomes: { Survived: 1, NoTestsCompleted: 1, Timeout: 2, NoCoverage: 1, Pending: 1, Killed: 1 },
  });
});

const empty: RawMeasurement = { exitCode: 0, stderr: '', stdout: '', coverage: null, mutation: null, suite: null };

test('reports a startup diagnostic without inventing counts when Vitest produced no report', () => {
  expect(() => suiteHealth(empty)).toThrow('Vitest produced no test report');
  expect(suiteHealth({ ...empty, exitCode: 3, stderr: ' config failed  ', stdout: 'log' })).toEqual({
    status: 'startup_error', passed: null, failed: null, skipped: null, failingNames: [], reason: 'config failed',
  });
  expect(diagnostic({ ...empty, exitCode: 12 })).toBe('Tool exited 12');
  expect(diagnostic({ ...empty, stderr: '  ', stdout: 'PREFIX' + 'x'.repeat(2000) + '  ' })).toBe('x'.repeat(2000));
});

test('a collection error outranks an empty suite and preserves the first file diagnostic', () => {
  const raw = { ...empty, suite: { numTotalTests: 0, numPassedTests: 0, numPendingTests: 0, numFailedTests: 0,
    numFailedTestSuites: 1, numTodoTests: 0, testResults: [
      { name: '/tmp/product/src/a.ts', message: '', assertionResults: [] },
      { name: '/tmp/product/src/b.ts', message: 'unreadable module', assertionResults: [] },
    ] } };
  expect(suiteHealth(raw)).toMatchObject({ status: 'startup_error', reason: 'unreadable module' });
  expect(suiteHealth({ ...raw, exitCode: 3, stderr: 'setup failed',
    suite: { ...raw.suite, numFailedTestSuites: 0, testResults: [] } })).toMatchObject({ status: 'startup_error', reason: 'setup failed' });
});

test('counts pending and todo tests and identifies failures across files with the same test title', () => {
  const suite = { numTotalTests: 8, numPassedTests: 1, numFailedTests: 2, numPendingTests: 3, numTodoTests: 2,
    numFailedTestSuites: 2, testResults: ['src/a.ts', 'src/other/a.ts'].map(file => ({
      name: '/tmp/product/' + file, message: '', assertionResults: [
        { status: 'failed', fullName: 'group case' }, { status: 'passed', fullName: 'a pass' },
      ],
    })) };
  expect(suiteHealth({ ...empty, exitCode: 1, suite })).toEqual({
    status: 'failed', passed: 1, failed: 2, skipped: 5,
    failingNames: ['src/a.ts::group case', 'src/other/a.ts::group case'],
  });
});
