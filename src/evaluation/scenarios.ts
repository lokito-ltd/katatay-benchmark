export interface Observation {
  id: string; version: number; status: 'passed' | 'failed' | 'unavailable' | 'predecessor_failed';
  actual?: unknown; reason?: string;
}

export interface TestIdentity { id: string; version: number; digest?: string }

export function summarize(results: Observation[], baseline: Observation[], before: TestIdentity[] = baseline, after: TestIdentity[] = results) {
  const count = (items: Observation[]) => ({ passed: items.filter(r => r.status === 'passed').length, total: items.length });
  const regressions = results.filter(r => r.status === 'failed' && baseline.some(
    previous => previous.id === r.id && previous.version === r.version && previous.status === 'passed'
  )).map(r => r.id);
  const old = new Map(before.map(c => [c.id, c]));
  const current = new Set(after.map(c => c.id));
  const added = after.filter(c => !old.has(c.id)).map(c => c.id);
  const revised = after.filter(c => old.has(c.id) && old.get(c.id)!.version !== c.version).map(c => c.id);
  const retired = before.filter(c => !current.has(c.id)).map(c => c.id);
  const edited = after.filter(c => old.get(c.id)?.version === c.version && old.get(c.id)?.digest !== c.digest).map(c => c.id);
  const changed = new Set([...added, ...revised]);
  return {
    status: [...baseline, ...results].some(r => r.status === 'unavailable') ? 'infrastructure_error' : 'scored',
    changes: { added, revised, retired, edited },
    newScenarios: count(results.filter(r => changed.has(r.id))), active: count(results),
    regressions: { count: regressions.length, ids: regressions }, scenarios: results,
  };
}
