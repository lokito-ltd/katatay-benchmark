import { posix } from 'node:path';

export interface Range { file: string; start: number; end: number }

export function addedRanges(file: string, diff: string): Range[] {
  const ranges = [];
  for (const hunk of diff.matchAll(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm)) {
    const start = Number(hunk[1]);
    const length = Number(hunk[2] ?? 1);
    if (length) ranges.push({ file, start, end: start + length - 1 });
  }
  return ranges;
}

export function productSource(file: string) {
  return /\.(?:[cm]?[jt]s|[jt]sx)$/.test(file)
    && !/(?:^|\/)(?:__tests__|tests?|node_modules|coverage|reports|fixtures|[.][^/]+)\/|\.(?:test|spec|config|d)\.[^.]+$/.test(file);
}

interface Location { start: { line: number } }
interface CoverageFile {
  statementMap: Record<string, Location>; s: Record<string, number>;
  branchMap: Record<string, Location & { locations: Location[] }>; b: Record<string, number[]>;
}

export function changedCoverage(report: Record<string, CoverageFile>, ranges: Range[]) {
  const lines = { covered: 0, eligible: 0 };
  const branches = { covered: 0, eligible: 0 };
  for (const file of new Set(ranges.map(range => range.file))) {
    const coverage = report['/tmp/product/' + file];
    if (!coverage) throw new Error('V8 omitted changed source: ' + file);
    const selected = ranges.filter(range => range.file === file);
    const changed = (line: number) => selected.some(range => range.start <= line && line <= range.end);
    // Istanbul line coverage is the maximum statement hit count on each start line.
    const hits = new Map<number, number>();
    for (const [id, statement] of Object.entries(coverage.statementMap)) {
      const line = statement.start.line;
      if (changed(line)) hits.set(line, Math.max(hits.get(line) ?? 0, coverage.s[id]));
    }
    lines.eligible += hits.size;
    lines.covered += [...hits.values()].filter(count => count > 0).length;
    for (const [id, branch] of Object.entries(coverage.branchMap)) {
      for (const [index, location] of branch.locations.entries()) {
        if (changed(location.start.line)) {
          branches.eligible++;
          if (coverage.b[id][index] > 0) branches.covered++;
        }
      }
    }
  }
  return { status: 'measured' as const, lines, branches };
}

interface SuiteReport {
  numTotalTests: number; numPassedTests: number; numFailedTests: number; numPendingTests: number;
  numTodoTests: number; numFailedTestSuites: number;
  testResults: { name: string; assertionResults: { status: string; fullName: string }[]; message: string }[];
}
interface MutationReport { files: Record<string, { mutants: { status: string; testsCompleted?: number }[] }> }
export interface RawMeasurement {
  exitCode: number; stdout: string; stderr: string; suite: SuiteReport | null;
  coverage: Record<string, CoverageFile> | null; mutation: MutationReport | null;
}

export function suiteHealth(raw: RawMeasurement) {
  const { suite } = raw;
  if (!suite) {
    if (!raw.exitCode) throw new Error('Vitest produced no test report');
    return { status: 'startup_error', reason: diagnostic(raw), passed: null, failed: null, skipped: null, failingNames: [] };
  }
  const failingNames = suite.testResults.flatMap(file => file.assertionResults
    .filter(test => test.status === 'failed')
    .map(test => posix.relative('/tmp/product', file.name) + '::' + test.fullName));
  let status = 'passed';
  if (suite.numFailedTests) status = 'failed';
  else if (raw.exitCode || suite.numFailedTestSuites) status = 'startup_error';
  else if (!suite.numTotalTests) status = 'no_tests';
  return { status, passed: suite.numPassedTests, failed: suite.numFailedTests,
    skipped: suite.numPendingTests + suite.numTodoTests, failingNames,
    ...(status === 'startup_error' && { reason: suite.testResults.find(file => file.message)?.message || diagnostic(raw) }) };
}

export function diagnostic(raw: RawMeasurement) {
  return (raw.stderr.trim() || raw.stdout.trim()).slice(-2000) || 'Tool exited ' + raw.exitCode;
}

export function mutationCounts(report: MutationReport) {
  const outcomes: Record<string, number> = {};
  let total = 0;
  for (const file of Object.values(report.files)) {
    for (const mutant of file.mutants) {
      const status = mutant.status === 'Survived' && mutant.testsCompleted === 0 ? 'NoTestsCompleted' : mutant.status;
      outcomes[status] = (outcomes[status] ?? 0) + 1;
      total++;
    }
  }
  return { status: 'measured' as const, killed: outcomes.Killed ?? 0, surviving: outcomes.Survived ?? 0, total, outcomes };
}
