import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError, type Api } from '../api.ts';
import { chooseDate, giveReason, readAgain, writeAmounts } from './journals-texts.ts';
import { taxWords, WriteStore } from './write-state.ts';

const choices = { registered: false, taxCodes: [], accounts: [{ code: '6100', name: 'Rent', type: 'expense', role: null }] };
const nzd = (amount: string) => ({ amount, currency: 'NZD' });
const source = (state: string) => ({
  journal: { id: 'old', date: '2026-01-31', reason: 'Accrual', state, lines: [] },
  written: [
    { account: '6100', side: 'debit', amount: nzd('500') },
    { account: '8200', side: 'credit', amount: nzd('500') },
  ],
});

function stand(answers: (path: string, body?: object) => unknown) {
  const sent: string[] = [];
  const bodies: object[] = [];
  const answer = async (path: string, body?: object) => {
    sent.push(path);
    if (body) bodies.push(body);
    return answers(path, body);
  };
  return { sent, bodies, api: { get: answer, post: answer } as unknown as Api };
}

async function filled(post: (path: string) => unknown) {
  const { api, sent, bodies } = stand((path, body) => (body ? post(path) : choices));
  const store = new WriteStore(api, () => 2, 'new-id');
  await store.load('2026-03-31');
  store.reason('Accrual');
  store.account(0, '6100');
  store.amount(0, 'debit', '12.50');
  store.account(1, '6100');
  return { store, sent, bodies };
}

test('the second line is offered the other side, and a journal is checked before it is written', async () => {
  const written = { id: 'new-id', date: '2026-03-31', lines: [] };
  const { store, sent, bodies } = await filled((path) => (path.includes('dryRun') ? { date: '2026-03-31', tax: [] } : { journal: written }));
  assert.equal(store.draft().lines[1]?.credit, '12.50');
  assert.equal(await store.send(), undefined);
  assert.equal(store.step().kind, 'checked');
  assert.deepEqual(await store.send(), written);
  assert.deepEqual(sent.slice(-2), ['/api/journals?dryRun=true', '/api/journals']);
  assert.deepEqual(bodies.at(-1), {
    id: 'new-id',
    date: '2026-03-31',
    reason: 'Accrual',
    lines: [
      { account: '6100', side: 'debit', amount: '12.50' },
      { account: '6100', side: 'credit', amount: '12.50' },
    ],
  });
});

test('a change after checking means checking again, and an unequal journal is not sent', async () => {
  const { store, sent } = await filled(() => ({ date: '2026-03-31', tax: [] }));
  await store.send();
  store.amount(1, 'credit', '12');
  assert.equal(store.step().kind, 'idle');
  assert.match(store.short(), /^Credits are 0\.50 short\./);
  const before = sent.length;
  await store.send();
  assert.equal(sent.length, before);
});

test('a mistyped or negative amount is never balanced', async () => {
  const { store } = await filled(() => ({ date: '2026-03-31', tax: [] }));
  for (const wrong of ['1.234', '-12.50', '0', '12.5x']) {
    store.amount(0, 'debit', wrong);
    assert.equal(store.balanced(), false);
    assert.match(store.short(), /^Line 1: write the amount/);
  }
});

test('a write whose answer is lost is offered again as the same write', async () => {
  const written = { id: 'new-id', date: '2026-03-31', lines: [] };
  let lost = true;
  const { store, sent, bodies } = await filled((path) => {
    if (path.includes('dryRun')) return { date: '2026-03-31', tax: [] };
    if (lost) throw new ApiError(0, 'unavailable', '');
    return { journal: written };
  });
  await store.send();
  await store.send();
  assert.equal(store.step().kind, 'checked');
  lost = false;
  assert.deepEqual(await store.send(), written);
  assert.deepEqual(sent.slice(-2), ['/api/journals', '/api/journals']);
  assert.deepEqual(bodies.at(-1), bodies.at(-2));
});

test('an account with one GST code gets it, and a code the next account does not take is dropped with its answers', async () => {
  const code = (name: string) => ({ code: name, label: name, direction: 'none', reasons: [], supplyInfo: false });
  const registered = {
    registered: true,
    taxCodes: [code('standard_purchase'), code('outside')],
    accounts: [
      { code: '6100', name: 'Rent', type: 'expense', role: null },
      { code: '2200', name: 'GST', type: 'liability', role: 'tax' },
    ],
  };
  const { api } = stand(() => registered);
  const store = new WriteStore(api, () => 2, 'new-id');
  await store.load('2026-03-31');
  const chosen = () => store.draft().lines.map(({ tax, reason, supplyInfo }) => [tax, reason, supplyInfo])[0];
  store.account(0, '6100');
  assert.deepEqual(chosen(), ['', '', '']);
  store.change(0, { tax: 'standard_purchase', reason: 'why', supplyInfo: 'held' });
  store.account(0, '6100');
  assert.deepEqual(chosen(), ['standard_purchase', 'why', 'held']);
  store.account(0, '2200');
  assert.deepEqual(chosen(), ['outside', '', '']);
  store.change(0, { tax: 'input_adjustment' });
  store.account(0, '2200');
  assert.deepEqual(chosen(), ['input_adjustment', '', '']);
});

test('an answer about a tax invoice does not outlive a change of side', async () => {
  const { api } = stand(() => ({ registered: true, taxCodes: [], accounts: [] }));
  const store = new WriteStore(api, () => 2, 'new-id');
  await store.load('2026-03-31');
  const answer = () => store.draft().lines[0]!.supplyInfo;
  store.amount(0, 'debit', '10');
  store.change(0, { supplyInfo: 'held' });
  store.amount(0, 'debit', '12');
  assert.equal(answer(), 'held');
  store.amount(0, 'credit', '12');
  assert.equal(answer(), '');
});

test('a date whose accounts were not read is read again before anything is sent', async () => {
  let down = false;
  const { api, sent } = stand(() => {
    if (down) throw new ApiError(0, 'unreachable', '');
    return choices;
  });
  const store = new WriteStore(api, () => 2, 'new-id');
  await store.load('2026-03-31');
  store.account(0, '6100');
  store.amount(0, 'debit', '1');
  store.account(1, '6100');
  store.reason('Accrual');
  down = true;
  await store.date('2026-03-30');
  down = false;
  const before = sent.length;
  assert.equal(await store.send(), undefined);
  assert.deepEqual(sent.slice(before), ['/api/journals/choices?date=2026-03-30']);
  assert.deepEqual(store.step(), { kind: 'failed', words: [readAgain] });
  await store.send();
  assert.equal(sent.at(-1), '/api/journals?dryRun=true');
});

test('an emptied date is asked for and nothing is sent', async () => {
  const { store, sent } = await filled(() => ({ date: '2026-03-31', tax: [] }));
  await store.date('');
  const before = sent.length;
  await store.send();
  assert.deepEqual(store.step(), { kind: 'failed', words: [chooseDate] });
  assert.equal(sent.length, before);
});

test('a late failure for an earlier date says nothing about the newer one', async () => {
  let fail = () => {};
  const { api } = stand((path) => (path.endsWith('2026-03-29') ? new Promise((_, reject) => (fail = () => reject(new ApiError(0, 'unreachable', '')))) : choices));
  const store = new WriteStore(api, () => 2, 'new-id');
  await store.load('2026-03-31');
  const earlier = store.date('2026-03-29');
  await store.date('2026-03-30');
  fail();
  await earlier;
  assert.equal(store.step().kind, 'idle');
});

test('a locked answer keeps everything typed', async () => {
  const { store } = await filled(() => {
    throw new ApiError(403, 'locked', '');
  });
  const typed = store.draft();
  await store.send();
  assert.equal(store.step().kind, 'locked');
  assert.equal(store.draft(), typed);
});

test('a copy takes the lines and the reason, and a refused journal asks for another date', async () => {
  for (const [state, date] of [['refused', ''], ['booked', '2026-03-31']] as const) {
    const { api } = stand((path) => (path.includes('choices') ? choices : source(state)));
    const store = new WriteStore(api, () => 2, 'new-id');
    await store.load('2026-03-31', 'old');
    assert.equal(store.draft().date, date);
    assert.equal(store.draft().reason, 'Accrual');
    assert.deepEqual(store.draft().lines.map(({ account, debit, credit }) => [account, debit, credit]), [['6100', '5.00', ''], ['8200', '', '5.00']]);
    assert.equal(store.add(), 2);
  }
});

test('a journal for a locked date is written on the day its check named', async () => {
  const moved = { bookedOn: '2026-04-01' };
  const written = { journal: { id: 'new-id', date: '2026-03-31', lines: [] } };
  const { store, sent } = await filled((path) => (path.includes('dryRun') ? { date: '2026-03-31', tax: [], moved } : written));
  await store.send();
  await store.send();
  assert.deepEqual(sent.slice(-2), ['/api/journals?dryRun=true', '/api/journals?bookOn=2026-04-01']);
});

test('the tax of a line is told with the side it books on, a purchase signed the other way, and nothing for none', () => {
  const codes = (['purchase', 'sale', 'none'] as const).map((direction) => ({ code: direction, label: direction, direction, reasons: [], supplyInfo: false }));
  const row = (line: number, code: string, amount: string) => ({ row: line, code, tax: { amount, currency: 'NZD' } });
  const rows = [row(1, 'purchase', '1500'), row(2, 'none', '0'), row(3, 'sale', '300'), row(4, 'sale', '-300'), row(5, 'purchase', '-200')];
  assert.deepEqual(taxWords(rows, codes, (amount) => amount), [
    'Line 1: GST of 1500 is booked on its own line, as a debit.',
    'Line 3: GST of 300 is booked on its own line, as a credit.',
    'Line 4: GST of 300 is booked on its own line, as a debit.',
    'Line 5: GST of 200 is booked on its own line, as a credit.',
  ]);
  assert.deepEqual(taxWords([row(2, 'input_adjustment', '1500')], codes, (amount) => amount), [
    'Line 2: box 9 of the GST return for the period of this journal goes up by 1500, so that much more GST is to pay. No other GST line is booked.',
  ]);
});

test('writing a refused journal again names it, so its refused line is taken off', async () => {
  const written = { id: 'new-id', date: '2026-03-31', lines: [] };
  const { api, sent } = stand((path, body) => {
    if (body) return path.includes('dryRun') ? { date: '2026-03-31', tax: [] } : { journal: written };
    return path.includes('choices') ? choices : source('refused');
  });
  const store = new WriteStore(api, () => 2, 'new-id');
  await store.load('2026-03-31', 'old');
  await store.date('2026-03-31');
  await store.send();
  await store.send();
  assert.deepEqual(sent.slice(-2), ['/api/journals?dryRun=true&replaces=old', '/api/journals?replaces=old']);
});

test('checking a journal with no reason or no amounts says what is missing and sends nothing', async () => {
  const { api, sent } = stand(() => choices);
  const store = new WriteStore(api, () => 2, 'new-id');
  await store.load('2026-03-31');
  const loaded = sent.length;
  const said = async () => {
    assert.equal(await store.send(), undefined);
    const step = store.step();
    return step.kind === 'failed' && step.words;
  };
  assert.deepEqual(await said(), [giveReason]);
  store.reason('Accrual');
  assert.deepEqual(await said(), [writeAmounts]);
  store.account(0, '6100');
  store.amount(0, 'debit', '1');
  assert.equal(await store.send(), undefined);
  assert.notEqual(store.short(), '');
  assert.equal(sent.length, loaded);
});
