export interface Command {
  type: string;
  [field: string]: unknown;
}

export interface Context {
  now: string;
  capture(order: string, cents: number, token: string, key?: string): Promise<{status: string; receipt?: string}>;
}

export async function execute(_store: string, command: Command, _context: Context): Promise<unknown> {
  if (command.type === 'health') return { ok: true };
  return { error: 'unsupported' };
}
