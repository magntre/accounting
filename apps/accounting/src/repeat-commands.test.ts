import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { Host, Services } from './command.ts';
import { repeatCommands } from './repeat-commands.ts';

const fields = {
  supplier: 'Example Supplier',
  currency: 'NZD',
  lines: [{ account: '400', amount: '100' }],
  day: 1,
  everyMonths: 1,
  first: '2000-01-01',
};

async function refusal(given: unknown, values: Record<string, string> = {}, books = [{ zone: 'Pacific/Auckland' }]): Promise<string> {
  const client = { query: async (sql: string) => ({ rows: sql.includes('FROM books') ? books : [] }) };
  const services = {
    database: { withTenant: async (_tenant: string, work: (stand: typeof client) => unknown) => work(client) },
  } as unknown as Services;
  const host = { input: async () => Buffer.from(JSON.stringify(given)) } as unknown as Host;
  const lines: string[] = [];
  const say = (line: string) => void lines.push(line);
  const code = await repeatCommands['bills repeat']!.act(services, { tenant: 'tenant', id: randomUUID(), ...values }, { say, warn: say }, host, {});
  assert.equal(code, 2);
  return lines.join('\n');
}

test('bills repeat says what it expects, and stores nothing it was not sure of', async () => {
  const recent = { ...fields, first: new Date(Date.now() - 100 * 86_400_000).toISOString().slice(0, 10) };
  assert.match(await refusal({}), /day \(1 to 31\), everyMonths \(1 to 120\)/);
  assert.match(await refusal(fields, { id: 'rent' }), /--id must be a UUID/);
  assert.match(await refusal(fields, { revision: '0' }), /--revision a number/);
  assert.match(await refusal(fields), /too far back/);
  assert.match(await refusal(recent), /--past/);
  assert.match(await refusal(recent, { revision: '1' }), /bills repeats shows its revision/);
  assert.match(await refusal(recent, {}, []), /no books/);
});
