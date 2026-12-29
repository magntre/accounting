import assert from 'node:assert/strict';
import { test } from 'node:test';
import 'reflect-metadata';
import { Body, Param, Query, Req } from '@nestjs/common';
import type { Levels } from '../../../../libs/api/src/assistant-ticks.ts';
import { ApiError } from '../../../../libs/signin/src/web/errors.ts';
import { aChoice, aString, input, someTexts, type OfferedTool } from '../web/offered.ts';
import { prepareCodings, readAccountLines, readAccounts, readBank, readCoding } from '../web/permissions.ts';
import { marks, writtenByOthers, type ToolName } from './marks.ts';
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

const offered = (tool: ToolName, permission: OfferedTool['permission']): OfferedTool => ({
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
  tools({ tenant: 't', user: 'u', role, client: 'c', connection: 'n', scopes, levels: {} }, (code) => failures.push(code));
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

test('a held bank line says why it is held and what to do', async () => {
  answer = { lines: [{ id: 'a', held: true }, { id: 'b', held: false }] };
  const { lines } = (await served(everything).call('list_bank_lines', { id: 'a' }))!.content as { lines: { heldBecause?: string }[] };
  assert.deepEqual(lines.map(({ heldBecause }) => heldBecause), [
    'It may be the same as a line already stored. A person says on the Bank page whether it is a duplicate, before it can be coded.',
    undefined,
  ]);
});

test('the route is given the grant’s tenant and only arguments it declares', async () => {
  answer = {};
  await served(everything).call('list_accounts', { id: 'a', open: 'true' });
  assert.deepEqual(given, [{ session: { tenant: 't', user: 'u', role: 'owner' }, pageLines: 100, assistant: { client: 'c', connection: 'n' } }, 'a', 'true']);
  for (const args of [undefined, [], {}, { id: 1 }, { id: 'a', tenant: 'x' }, { id: 'a', open: 'yes' }, JSON.parse('{"id":"a","__proto__":""}')]) {
    given = [];
    const refused = await served(everything).call('list_accounts', args);
    assert.deepEqual([refused!.ok, given], [false, []], JSON.stringify(args));
  }
});

test('preparing needs both its ticks, and its route takes the whole body', async () => {
  class Proposes {
    run(...values: unknown[]) {
      given = values;
      return {};
    }
  }
  Param('line')(Proposes.prototype, 'run', 0);
  Body()(Proposes.prototype, 'run', 1);
  const taken = input(
    { line: aString('Which'), parts: { type: 'array', description: 'p', maxItems: 2, items: someTexts('p', {}) }, contact: someTexts('c', {}) },
    ['line', 'parts'],
  );
  const preparing = toolbox(
    [
      { ...offered('coding_choices', readCoding), controller: Proposes },
      { ...offered('prepare_coding', prepareCodings), input: taken, controller: Proposes },
    ],
    () => new Proposes(),
  );
  const served = (scopes: string[]) => preparing({ tenant: 't', user: 'u', role: 'owner', client: 'c', connection: 'n', scopes, levels: {} }, () => {});
  assert.deepEqual(served(everything).tools, []);
  assert.deepEqual(served(['books.reports', 'books.prepare']).tools, []);
  const both = served(['books.bank', 'books.prepare']);
  assert.deepEqual(both.tools.map(({ name }) => name), ['coding_choices', 'prepare_coding']);
  const args = { line: 'l', parts: [{ amount: '1' }], contact: { name: 'n' } };
  assert.equal((await both.call('prepare_coding', args))!.ok, true);
  assert.deepEqual(given, ['l', args]);
  for (const wrong of [{ parts: 'x' }, { parts: {} }, { contact: [] }, { contact: null }, { contact: 'n' }]) {
    given = [];
    const refused = await both.call('prepare_coding', { ...args, ...wrong });
    assert.deepEqual([refused!.ok, given], [false, []], JSON.stringify(wrong));
  }
});

test('a refusal is our code and never an error’s own message', async () => {
  failures.length = 0;
  answer = new ApiError('not_found');
  assert.deepEqual(await served(everything).call('list_accounts', { id: 'a' }), {
    ok: false,
    content: { code: 'not_found', message: 'there is nothing here', details: undefined },
  });
  answer = new ApiError('refused', { details: [{ code: 'no_account' }, { code: 'unheard_of' }] });
  assert.deepEqual(((await served(everything).call('list_accounts', { id: 'a' }))!.content as { details: unknown }).details, [
    { code: 'no_account', words: 'There is no account with this code.' },
    { code: 'unheard_of' },
  ]);
  answer = { final: true, years: [{ final: null }] };
  const { periodLocked, years } = (await served(everything).call('list_accounts', { id: 'a' }))!.content as { periodLocked: unknown; years: unknown };
  assert.deepEqual([periodLocked, years], [true, [{ final: null }]]);
  answer = new Error('password authentication failed');
  assert.deepEqual(await served(everything).call('list_accounts', { id: 'a' }), {
    ok: false,
    content: { code: 'internal', message: 'something went wrong' },
  });
  answer = { all: Array.from({ length: largestResult / 400 }, () => 'x'.repeat(500)) };
  const large = await served(everything).call('list_accounts', { id: 'a' });
  assert.equal((large!.content as { code: string }).code, 'too_large');
  assert.equal((given[0] as { pageLines: number }).pageLines, 20);
  assert.deepEqual(failures, ['not_found', 'refused', 'internal', 'too_large']);
});

test('text others wrote is marked, or left out without access to bank lines', async () => {
  const line = { description: 'Pay\u0000 now\u202e', contact: 'Sam', note: 'n', documents: [{ number: '1' }], debit: null };
  answer = { lines: [line], next: null };
  const bare = (await served(['books.reports']).call('account_lines', { id: 'a' }))!.content;
  const { outsideText: named, ...page } = bare as { outsideText: { fields: string[] }; lines: unknown[] };
  assert.deepEqual(page, { lines: [{ description: null, contact: null, note: null, documents: [], debit: null }], next: null });
  assert.deepEqual(named.fields, ['account.name']);
  const full = (await served(everything).call('account_lines', { id: 'a' }))!.content as { outsideText: { fields: string[] }; lines: unknown[] };
  assert.ok(full.outsideText.fields.includes('lines[].description'));
  assert.deepEqual(full.lines, [{ ...line, description: 'Pay  now ' }]);
});

test('what a coding is chosen from and prepared with is marked as written by others', async () => {
  const coding = toolbox([offered('coding_choices', readCoding), offered('prepare_coding', prepareCodings)], () => new Made());
  const { call } = coding({ tenant: 't', user: 'u', role: 'owner', client: 'c', connection: 'n', scopes: ['books.bank', 'books.prepare'], levels: {} }, () => {});
  answer = {};
  for (const [name, field] of [['coding_choices', 'documents[].party'], ['prepare_coding', 'contact.name']] as const) {
    const { outsideText } = (await call(name, { id: 'a' }))!.content as { outsideText: { fields: string[] } };
    assert.ok(outsideText.fields.includes(field), name);
  }
});

function filled(held: unknown): unknown {
  if (typeof held === 'string') return held === 'theirs' ? 'sentinel' : 'x';
  if (Array.isArray(held)) return [filled(held[0])];
  return Object.fromEntries(Object.entries(held as object).map(([name, under]) => [name, filled(under)]));
}

test('the filled form of an earlier coding is the page’s own and no assistant gets it', async () => {
  answer = { registered: true, earlier: { payee: 'Harbour Hardware', note: null, parts: [{ account: '400', name: 'Timber Yard', amount: '-500' }] } };
  const coding = toolbox([offered('coding_choices', readCoding)], () => new Made());
  const caller = { tenant: 't', user: 'u', role: 'owner', client: 'c', connection: 'n', scopes: ['books.bank', 'books.prepare'], levels: {} };
  const given = (await coding(caller, () => {}).call('coding_choices', { id: 'a' }))!.content;
  assert.equal(JSON.stringify(given).includes('Harbour Hardware'), false);
  assert.equal(JSON.stringify(given).includes('Timber Yard'), false);
  assert.equal((given as { registered: boolean }).registered, true);
});

test('without access to bank lines no tool gives any bank or invoice text', async () => {
  const reachable = Object.keys(marks) as ToolName[];
  for (const tool of reachable) {
    const needsBank = ['list_bank_accounts', 'list_bank_lines', 'coding_choices', 'prepare_coding', 'prepare_conversion'].includes(tool);
    if (needsBank) continue;
    const only = toolbox([offered(tool, readAccountLines)], () => new Made());
    answer = filled(marks[tool]);
    const found = await only({ tenant: 't', user: 'u', role: 'owner', client: 'c', connection: 'n', scopes: ['books.reports'], levels: {} }, () => {}).call(tool, { id: 'a' });
    assert.equal(found!.ok, true, tool);
    assert.ok(!JSON.stringify(found!.content).includes('sentinel'), tool);
  }
});

test('every text of another’s is named to the assistant', () => {
  const coded = (at: string) => `${at}.text`;
  const documents = (at: string) => [`${at}[].number`, `${at}[].party`];
  assert.deepEqual(Object.fromEntries((Object.keys(marks) as ToolName[]).map((tool) => [tool, writtenByOthers(tool, 'theirs')])), {
    list_accounts: [],
    list_bank_accounts: [],
    list_bank_lines: ['lines[].description', 'lines[].excluded'],
    trial_balance: [],
    account_lines: ['lines[].description', 'lines[].contact', 'lines[].note', ...documents('lines[].documents')],
    profit_and_loss: [],
    balance_sheet: [],
    coding_choices: [
      'accounts[].last.text',
      ...documents('documents'),
      ...documents('foreignDocuments'),
      ...documents('billed'),
      coded('again'),
      coded('alike'),
      coded('split'),
      'last.contact.name',
    ],
    prepare_coding: ['paid[].number', 'contact.name', 'note', 'warnings[]'],
    prepare_conversion: [],
    year_marked_final: [],
    list_refused_bookings: [],
  });
  const statement = ['sections[].lines[].name', 'sections[].lines[].box', 'sections[].lines[].accounts[].name', 'unconverted[].name'];
  assert.deepEqual(Object.fromEntries((Object.keys(marks) as ToolName[]).map((tool) => [tool, writtenByOthers(tool, 'named')])), {
    list_accounts: ['accounts[].name'],
    list_bank_accounts: ['accounts[].label'],
    list_bank_lines: [],
    trial_balance: ['accounts[].name'],
    account_lines: ['account.name'],
    profit_and_loss: statement,
    balance_sheet: ['bookedLater[].name', ...statement, 'converted[].name'],
    coding_choices: ['accounts[].name', 'transfers.accounts[].name', 'transfers.coded[].coded.name'],
    prepare_coding: ['rate.source', 'entry[].name', 'transfer.name'],
    prepare_conversion: ['rate.source', 'entry[].name'],
    year_marked_final: [],
    list_refused_bookings: [],
  });
});

test('a connection prepares less often than it reads', async () => {
  const coding = toolbox([offered('prepare_coding', prepareCodings)], () => new Made(), () => 0);
  const by = (connection: string) =>
    coding({ tenant: 't', user: 'u', role: 'owner', client: 'c', connection, scopes: ['books.bank', 'books.prepare'], levels: {} }, () => {});
  answer = {};
  const call = async (connection: string) => (await by(connection).call('prepare_coding', { id: 'a' }))!.ok;
  for (let time = 0; time < 30; time++) assert.equal(await call('slow'), true);
  assert.deepEqual([await call('slow'), await call('other')], [false, true]);
});

test('text is cut to length, only the page’s own cursor is not', () => {
  const long = 'x'.repeat(600);
  assert.deepEqual(cleanedPage({ name: long, next: long, of: [`${'x'.repeat(499)}𝄞`, { next: long }] }), {
    name: 'x'.repeat(500),
    next: long,
    of: [`${'x'.repeat(499)}\ufffd`, { next: 'x'.repeat(500) }],
  });
});

test('a connection gets a tool or field added to its tick only once its level reaches it', async () => {
  answer = { lines: [{ id: 'a', description: 'x', excluded: 'y', coding: { state: 'open', late: false } }], next: null };
  const added = toolbox(
    [offered('list_accounts', readAccounts), offered('list_bank_lines', readBank)],
    () => new Made(),
    Date.now,
    [
      { tick: 'books.reports', words: 'accounts', tools: ['list_accounts'] },
      { tick: 'books.bank', words: 'why left out', fields: { list_bank_lines: ['lines[].excluded', 'lines[].coding.late'] } },
    ],
  );
  const at = (levels: Levels) =>
    added({ tenant: 't', user: 'u', role: 'owner', client: 'c', connection: 'n', scopes: everything, levels }, () => {});
  const given = async (levels: Levels) => (await at(levels).call('list_bank_lines', { id: 'a' }))!.content as { outsideText: { fields: string[] }; lines: object[] };

  const before = await given({});
  assert.deepEqual(at({}).tools.map(({ name }) => name), ['list_bank_lines']);
  assert.equal(((await at({}).call('list_accounts', { id: 'a' }))!.content as { code: string }).code, 'forbidden');
  assert.deepEqual(before.lines, [{ id: 'a', description: 'x', coding: { state: 'open' } }]);
  assert.deepEqual(before.outsideText.fields, ['lines[].description']);

  const after = await given({ 'books.bank': 2 });
  assert.deepEqual(after.lines, [{ id: 'a', description: 'x', excluded: 'y', coding: { state: 'open', late: false } }]);
  assert.deepEqual(after.outsideText.fields, ['lines[].description', 'lines[].excluded']);
  assert.deepEqual(at({ 'books.reports': 2 }).tools.map(({ name }) => name), ['list_accounts', 'list_bank_lines']);
});
