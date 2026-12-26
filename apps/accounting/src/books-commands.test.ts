import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bookCommands } from './books-commands.ts';
import type { Host, Services } from './command.ts';
import { asTheLedger } from '../test/ledger-refusals.ts';

const exporting = bookCommands['books export']!;

test('books export asks for the ledger, unless told to do without it', () => {
  assert.equal(exporting.ledger!({}), true);
  assert.equal(exporting.ledger!({ 'without-ledger': 'true' }), false);
});

test('a ledger that does not answer fails the export by name, before any file', async () => {
  const client = { query: async () => ({ rows: [{ name: 'Example', ledgerId: 'ledger', currency: 'NZD' }] }) };
  const services = {
    database: { withTenant: async (_tenant: string, work: (given: typeof client) => unknown) => work(client) },
    ledger: asTheLedger({
      getTrialBalance: async () => {
        throw new Error('14 UNAVAILABLE');
      },
    }),
  } as unknown as Services;
  const output = { say: () => {}, warn: () => {} };
  await assert.rejects(
    exporting.act(services, { tenant: 'tenant', out: '/nowhere/books.zip' }, output, {} as Host, {}),
    /the journal cannot be read: 14 UNAVAILABLE\. --without-ledger/,
  );
});
