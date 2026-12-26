import assert from 'node:assert/strict';
import { test } from 'node:test';
import 'reflect-metadata';
import { Param, Query, Req } from '@nestjs/common';
import { ApiError } from '../../../../libs/signin/src/web/errors.ts';
import { aChoice, aString, input, type OfferedTool } from '../web/offered.ts';
import { readAccountLines, readAccounts, readBank } from '../web/permissions.ts';
import { cleanedPage, largestResult, toolbox } from './tools.ts';

let answer: unknown;
let given: unknown[] = [];

class Made {
  run(...values: unknown[]) {
    given = values;
    if (answer instanceof Error) throw answer;
    return answer;
  }
}
Req()(Made.prototype, 'run', 0);
Param('id')(Made.prototype, 'run', 1);
Query('open')(Made.prototype, 'run', 2);

const offered = (tool: string, permission: OfferedTool['permission']): OfferedTool => ({
  tool,
  permission,
  description: tool,
  input: input({ id: aString('Which'), open: aChoice('Only open') }, ['id']),
  controller: Made,
  method: 'run',
});

const tools = toolbox(
  [offered('list_accounts', readAccounts), offered('account_lines', readAccountLines), offered('list_bank_lines', readBank)],
  () => new Made(),
);
const failures: string[] = [];
const served = (scopes: string[], role = 'owner') =>
  tools({ tenant: 't', user: 'u', role, scopes }, (code) => failures.push(code));
const everything = ['books.reports', 'books.bank'];
const names = (scopes: string[], role?: string) => served(scopes, role).tools.map(({ name }) => name);

test('only what the grant and the role allow is listed, and only that runs', async () => {
  assert.deepEqual(names(everything), ['list_accounts', 'account_lines', 'list_bank_lines']);
  assert.deepEqual(names(['books.reports']), ['list_accounts', 'account_lines']);
  assert.deepEqual(names(['books.bank']), ['list_bank_lines']);
  assert.deepEqual(names(everything, 'nobody'), []);
  given = [];
  const refused = await served(['books.reports']).call('list_bank_lines', { id: 'a' });
  assert.deepEqual([refused!.ok, (refused!.content as { code: string }).code, given], [false, 'forbidden', []]);
  assert.equal(await served(everything).call('import_accounts', {}), undefined);
});

test('the route is given the grant’s tenant and only arguments it declares', async () => {
  answer = {};
  await served(everything).call('list_accounts', { id: 'a', open: 'true' });
  assert.deepEqual(given, [{ session: { tenant: 't', user: 'u', role: 'owner' }, pageLines: 100 }, 'a', 'true']);
  for (const args of [undefined, [], {}, { id: 1 }, { id: 'a', tenant: 'x' }, { id: 'a', open: 'yes' }, JSON.parse('{"id":"a","__proto__":""}')]) {
    given = [];
    const refused = await served(everything).call('list_accounts', args);
    assert.deepEqual([refused!.ok, given], [false, []], JSON.stringify(args));
  }
});

test('a refusal is our code and never an error’s own message', async () => {
  failures.length = 0;
  answer = new ApiError('not_found');
  assert.deepEqual(await served(everything).call('list_accounts', { id: 'a' }), {
    ok: false,
    content: { code: 'not_found', message: 'there is nothing here', details: undefined },
  });
  answer = new Error('password authentication failed');
  assert.deepEqual(await served(everything).call('list_accounts', { id: 'a' }), {
    ok: false,
    content: { code: 'internal', message: 'something went wrong' },
  });
  answer = { all: Array.from({ length: largestResult / 400 }, () => 'x'.repeat(500)) };
  const large = await served(everything).call('list_accounts', { id: 'a' });
  assert.equal((large!.content as { code: string }).code, 'too_large');
  assert.equal((given[0] as { pageLines: number }).pageLines, 20);
  assert.deepEqual(failures, ['not_found', 'internal', 'too_large']);
});

test('text others wrote is marked, or left out without access to bank lines', async () => {
  const line = { description: 'Pay\u0000 now\u202e', contact: 'Sam', note: 'n', documents: [{ number: '1' }], debit: null };
  answer = { lines: [line], next: null };
  const bare = (await served(['books.reports']).call('account_lines', { id: 'a' }))!.content;
  assert.deepEqual(bare, { lines: [{ description: null, contact: null, note: null, documents: [], debit: null }], next: null });
  const full = (await served(everything).call('account_lines', { id: 'a' }))!.content as { outsideText: { fields: string[] }; lines: unknown[] };
  assert.ok(full.outsideText.fields.includes('lines[].description'));
  assert.deepEqual(full.lines, [{ ...line, description: 'Pay  now ' }]);
});

test('text is cut to length, only the page’s own cursor is not', () => {
  const long = 'x'.repeat(600);
  assert.deepEqual(cleanedPage({ name: long, next: long, of: [`${'x'.repeat(499)}𝄞`, { next: long }] }), {
    name: 'x'.repeat(500),
    next: long,
    of: [`${'x'.repeat(499)}\ufffd`, { next: 'x'.repeat(500) }],
  });
});
