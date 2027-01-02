import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PoolClient } from 'pg';
import { newZealand } from '../countries/nz/index.ts';
import type { Dated } from '../tax/settings.ts';
import { rejected } from '../web/errors.ts';
import { judgeCoding, type Account, type CodedPart, type Part } from './parts.ts';
import { answeredBy, arriving, fitting, missing, transferOf, type Waiting } from './transfers.ts';

const side = (more: Partial<Waiting> = {}): Waiting => ({
  posting: 'p1', line: 'l1', account: 'everyday', other: 'card', date: '2025-05-01', amount: '-5000', ...more,
});
const moving = { account: 'card', other: 'everyday', date: '2025-05-04', amount: 5000n };

test('a waiting side fits the opposite amount between the same two accounts within five days', () => {
  assert.equal(fitting([side()], moving).length, 1);
  assert.equal(fitting([side({ date: '2025-04-29' })], moving).length, 1);
  for (const unfit of [{ date: '2025-04-28' }, { amount: '-5001' }, { amount: '5000' }, { account: 'savings' }, { other: 'savings' }]) {
    assert.deepEqual(fitting([side(unfit)], moving), [], JSON.stringify(unfit));
  }
});

test('money with a value can arrive in parts, each taking its share and the last the rest', () => {
  const abroad = side({ amount: '-100000', value: '170000' });
  const part = { ...moving, amount: 60000n };
  assert.deepEqual(fitting([abroad], part), [abroad]);
  assert.deepEqual(fitting([side({ amount: '-100000' })], part), []);
  assert.deepEqual(fitting([abroad], { ...moving, amount: 100001n }), []);
  const whole = side({ line: 'l2', amount: '-60000', value: '90000' });
  assert.deepEqual(fitting([abroad, whole], part), [whole]);
  assert.deepEqual(fitting([abroad, whole], part, 'l1'), [abroad]);
  assert.deepEqual(arriving({ amount: '-100000', value: '170000' }, 60000n), { value: 102000n, still: 40000n });
  assert.deepEqual(arriving({ amount: '-40000', value: '68000' }, 40000n), { value: 68000n, still: 0n });
  assert.deepEqual(arriving({ amount: '-100000', value: '170000' }, 33333n), { value: 56666n, still: 66667n });
  assert.deepEqual(arriving({ amount: '-200', value: '101' }, 100n), { value: 50n, still: 100n });
  assert.deepEqual(fitting([side({ amount: '-100000', value: '170000' })], { ...moving, amount: -5000n }), []);
});

test('one side that fits is answered, several are asked about, and a named one is taken on any day', () => {
  const two = [side(), side({ posting: 'p2', line: 'l2' })];
  assert.equal(answeredBy([], moving), undefined);
  assert.deepEqual(answeredBy([side()], moving), side());
  const asked = answeredBy(two, moving);
  assert.ok(asked && 'refused' in asked);
  assert.deepEqual(asked.refused.map(({ code, value }) => [code, value]), [['which_side', 'l1'], ['which_side', 'l2']]);
  assert.deepEqual(rejected(asked).details, [{ code: 'which_side', value: 'l1' }, { code: 'which_side', value: 'l2' }].map((detail) => (
    { ...detail, row: undefined, column: undefined, on: undefined }
  )));
  assert.deepEqual(answeredBy(two, moving, 'L2'), two[1]);
  assert.deepEqual(answeredBy([side({ date: '2025-03-01' })], moving, 'l1'), side({ date: '2025-03-01' }));
  const wrong = answeredBy(two, moving, 'l3');
  assert.ok(wrong && 'refused' in wrong);
  assert.equal(wrong.refused[0]!.code, 'no_other_side');
});

test('a side without its other one says what is missing', () => {
  const line = { line: 'l9', account: 'card', date: '2025-05-02', amount: '5000', coded: false, code: null, name: null, type: null, spread: null };
  const reaches = (upTo: string) => [{ account: 'card', upTo }];
  assert.deepEqual(missing(side(), [line], []), { kind: 'uncoded', line: 'l9', date: '2025-05-02' });
  const coded = { ...line, coded: true, code: '400', name: 'Travel', type: 'expense' };
  assert.deepEqual(missing(side(), [coded], []), { kind: 'coded', line: 'l9', date: '2025-05-02', coded: { code: '400', name: 'Travel' } });
  assert.deepEqual(missing(side(), [], []), { kind: 'not_taken_in' });
  assert.deepEqual(missing(side(), [], reaches('2025-05-03')), { kind: 'not_taken_in', upTo: '2025-05-03' });
  assert.deepEqual(missing(side(), [], reaches('2025-05-06')), { kind: 'not_found' });
});

const account = (code: string, role: string | null = null, bank = false): Account => ({ id: `id-${code}`, code, role, bank });
const through = account('850', 'transfers');
const accounts = [account('100', null, true), account('120', null, true), through];
const settings: Dated = {
  startsOn: '2024-04-01', registered: true, basis: 'payments', filingMonths: 6, cycleEndMonth: 3, balanceMonth: 3, rounding: 'per_line',
};

const judged = (part: CodedPart, more: { settings?: Dated } = { settings }) => {
  const line = { date: '2025-05-01', amount: -5000n, currency: 'NZD', bank: 'id-100' };
  const transfer = { named: '120', to: through };
  return judgeCoding([part], { line, accounts, country: newZealand, invoicesOpen: false, transfer, ...more });
};

test('money to another of your accounts goes to the transfers account, outside GST with no question', () => {
  const part = { account: '120', amount: '-50.00' };
  for (const more of [{ settings }, {}]) {
    const result = judged(part, more);
    assert.ok('lines' in result);
    assert.deepEqual(result.lines.map(({ account, side }) => `${side} ${account}`), ['credit id-100', 'debit id-850']);
    assert.deepEqual(result.rows.map(({ code, tax }) => [code, tax]), 'settings' in more ? [['outside', 0n]] : []);
  }
  const taxed = judged({ ...part, tax: 'standard_purchase' });
  assert.ok('refused' in taxed);
  assert.equal(taxed.refused[0]!.code, 'tax_code');
});

test('the transfers account is not named itself', () => {
  const result = judged({ account: '850', amount: '-50.00', tax: 'outside' });
  assert.ok('refused' in result);
  assert.equal(result.refused[0]!.code, 'account');
});

test('money does not move to the same account or to another currency', async () => {
  const rows = [{ id: 'everyday', code: '100', currency: 'NZD' }, { id: 'card', code: '120', currency: 'USD' }];
  const client = { query: async (sql: string) => ({ rows: sql.includes('bank_transfers') ? [] : rows }) } as unknown as PoolClient;
  const refusal = async (from: string, named: string, currency: string) => {
    const line = { bank: 'b', date: '2025-05-01', amount: '-5000', currency, home: 'NZD', account: from };
    const parts = [{ account: named, amount: '-50.00' }];
    const known = [account('100', null, true), account('120', null, true), through];
    const result = await transferOf(client, 'tenant', { line, parts, accounts: known });
    return result && 'refused' in result ? result.refused[0]!.code : undefined;
  };
  assert.equal(await refusal('everyday', '100', 'NZD'), 'same_account');
  assert.equal(await refusal('everyday', '120', 'NZD'), 'other_currency');
  assert.equal(await refusal('card', '100', 'USD'), 'other_currency');
  rows[0]!.currency = 'USD';
  assert.equal(await refusal('card', '100', 'USD'), undefined);
});

test('in one foreign currency the side that left is coded first, and only a bank fee may go beside it', async () => {
  const rows = [{ id: 'everyday', code: '100', name: 'Dollars', currency: 'USD' }, { id: 'card', code: '120', currency: 'USD' }];
  const client = { query: async (sql: string) => ({ rows: sql.includes('bank_transfers') ? [] : rows }) } as unknown as PoolClient;
  const known = [...accounts, { ...account('400'), type: 'expense' }, { ...account('200'), type: 'income' }];
  const moved = async (from: string, amount: string, parts: Part[]) => {
    const line = { bank: 'b', date: '2025-05-03', amount, currency: 'USD', home: 'NZD', account: from };
    return transferOf(client, 'tenant', { line, parts, accounts: known });
  };
  const early = await moved('card', '98500', [{ account: '100', amount: '985.00' }]);
  assert.ok(early && 'refused' in early);
  assert.deepEqual([early.refused[0]!.code, early.refused[0]!.value], ['side_not_coded', 'USD 985.00 from 100 Dollars, between 28 April and 8 May']);
  const left = await moved('everyday', '-101500', [{ account: '120', amount: '-1000.00' }, { account: '400', amount: '-15.00' }]);
  assert.ok(left && !('refused' in left));
  assert.deepEqual(left.moves, { amount: -100000n });
  for (const [parts, code] of [
    [[{ account: '120', amount: '-1000.00' }, { account: '200', amount: '-15.00' }], 'only_fee'],
    [[{ account: '120', amount: '-1000.00', other: 'l1' }], 'left_first'],
    [[{ account: '120', amount: '1000.00' }], 'wrong_way'],
    [[{ account: '120', amount: '0.00' }], 'bad_amount'],
  ] as const) {
    const result = await moved('everyday', '-101500', [...parts]);
    assert.ok(result && 'refused' in result, JSON.stringify(parts));
    assert.equal(result.refused[0]!.code, code);
  }
  const sent = { posting: 'p', line: 'l', account: 'everyday', other: 'card', date: '2025-05-02', amount: '-100000', value: '170000' };
  const answering = { query: async (sql: string) => ({ rows: sql.includes('bank_transfers') ? [sent] : rows }) } as unknown as PoolClient;
  const line = { bank: 'b', date: '2025-05-03', amount: '60000', currency: 'USD', home: 'NZD', account: 'card' };
  const part = await transferOf(answering, 'tenant', { line, parts: [{ account: '100', amount: '600.00' }], accounts: known });
  assert.ok(part && !('refused' in part));
  assert.deepEqual([part.moves, part.shown.stillOnTheWay], [{ amount: 60000n, value: 102000n }, { amount: '40000', currency: 'USD' }]);
  const nothing = await moved('everyday', '0', [{ account: '120', amount: '-1000.00' }]);
  assert.ok(nothing && 'refused' in nothing);
  assert.equal(nothing.refused[0]!.code, 'no_amount');
});

test('money to another of your accounts is the whole line, and other goes with nothing else', async () => {
  const client = { query: async () => assert.fail('refused before the database is asked') } as unknown as PoolClient;
  const line = { bank: 'b', date: '2025-05-01', amount: '-5000', currency: 'NZD', home: 'NZD', account: 'everyday' };
  const travel = { account: '400', amount: '-20.00' };
  const to = { account: '120', amount: '-30.00' };
  for (const parts of [[to, travel], [travel, to], [{ ...travel, amount: '-50.00', other: 'l1' }]]) {
    const result = await transferOf(client, 'tenant', { line, parts, accounts });
    assert.ok(result && 'refused' in result, JSON.stringify(parts));
    assert.equal(result.refused[0]!.code, 'bad_parts');
  }
});
