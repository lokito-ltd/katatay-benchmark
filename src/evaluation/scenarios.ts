export const scenarios = [
  { id: 'greeting.named', version: 1, fn: 'greeting', args: ['Ada'], expected: 'Hello, Ada!' },
  { id: 'greeting.empty', version: 1, fn: 'greeting', args: [''], expected: 'Hello, world!' },
  { id: 'farewell.named', version: 1, fn: 'farewell', args: ['Ada'], expected: 'Goodbye, Ada!' },
  { id: 'farewell.empty', version: 1, fn: 'farewell', args: [''], expected: 'Goodbye, world!' },
  { id: 'farewell.custom', version: 1, fn: 'farewell', args: ['Ada', 'See you'], expected: 'See you, Ada!' },
];

export interface Observation {
  id: string; version: number; status: 'passed' | 'failed' | 'unavailable';
  actual?: unknown; reason?: string;
}

export function summarize(results: Observation[], baseline: Observation[]) {
  const count = (items: Observation[]) => ({ passed: items.filter(r => r.status === 'passed').length, total: items.length });
  const regressions = results.filter(r => r.status === 'failed' && baseline.some(
    previous => previous.id === r.id && previous.version === r.version && previous.status === 'passed'
  )).map(r => r.id);
  return {
    status: [...baseline, ...results].some(r => r.status === 'unavailable') ? 'infrastructure_error' : 'scored',
    newScenarios: count(results.filter(r => r.id.startsWith('farewell.'))), active: count(results),
    regressions: { count: regressions.length, ids: regressions }, scenarios: results,
  };
}
