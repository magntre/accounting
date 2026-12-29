import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api, ApiError } from '../api.ts';
import { readOpening } from './books-api.ts';
import { correctable } from './opening-correction-api.ts';
import { CorrectionStore } from './opening-correction-state.ts';
import { balanceLines, balancingWords, bookedLines, changeRows, correctionFile, correctionProblem, correctionProblems, droppedWords, ourLines, reconciledWords, sideWords } from './opening-correction.ts';

const money = (amount: string, currency = 'NZD') => ({ amount, currency });
const found = {
  date: '2026-03-31',
  replaces: 'first',
  rows: [
    { code: '1000', side: 'debit' as const, amount: money('1250000') },
    { code: '1020', side: 'credit' as const, amount: money('5000', 'USD'), home: money('8400') },
  ],
};
const names = new Map([['1000', 'Bank'], ['1020', 'Dollar account']]);
const zone = 'Pacific/Auckland';
const refusal = (...details: object[]) => ({ error: { code: 'refused', requestId: 'r', details } });
const refused = (...details: { code: string; value?: string; on?: string; row?: number; column?: string }[]) =>
  new ApiError(409, 'refused', 'r', details);

test('the lines start as booked, and go back as a file with our headings', () => {
  const lines = bookedLines(found, 2);
  assert.deepEqual(lines, [
    { code: '1000', currency: '', debit: '12500.00', credit: '', home: '' },
    { code: '1020', currency: 'USD', debit: '', credit: '50.00', home: '84.00' },
  ]);
  const { codes, csv } = correctionFile([...lines, { code: '2000', currency: '', debit: '', credit: ' ', home: '' }, { code: '1100', currency: '', debit: '1,200.50', credit: '', home: '' }]);
  assert.deepEqual(codes, ['1000', '1020', '1100']);
  assert.equal(csv, 'code,debit,credit,currency,home_value\n"1000","12500.00","","",""\n"1020","","50.00","USD","84.00"\n"1100","1200.50","","",""\n');
});

test('a file fills the lines, whichever headings it has', () => {
  const rows = [['code', 'debit', 'credit'], ['1000', '1.00', '']].map((cells, skip) => ({ skip, cells }));
  assert.deepEqual(ourLines(rows), [{ code: '1000', currency: '', debit: '1.00', credit: '', home: '' }]);
  assert.deepEqual(
    balanceLines(
      [
        { row: 2, rows: [2], code: '1000', debit: 100n, credit: 0n },
        { row: 3, rows: [3], code: '1020', debit: 0n, credit: 8400n, abroad: { currency: 'USD', amount: 5000n } },
      ],
      2,
    ),
    [
      { code: '1000', currency: '', debit: '1.00', credit: '', home: '' },
      { code: '1020', currency: 'USD', debit: '', credit: '50.00', home: '84.00' },
    ],
  );
});

test('only what changes is shown, with the side it is on', () => {
  const plan = {
    date: found.date,
    replaces: 'first',
    reconciled: [{ code: '1000', date: '2026-04-30' }],
    changes: [
      { code: '1000', before: money('100'), after: money('-200'), difference: money('-300') },
      { code: '1020', before: money('5000', 'USD'), after: money('0', 'USD'), difference: money('-5000', 'USD'), home: { before: money('8400'), after: money('0'), difference: money('-8400') } },
    ],
  };
  assert.deepEqual(changeRows(plan, names, 2), [
    { account: '1000 Bank', before: '1.00 debit', after: '2.00 credit', difference: '3.00 credit' },
    { account: '1020 Dollar account', before: '50.00 USD debit (84.00 NZD)', after: '0.00 USD (0.00 NZD)', difference: '50.00 USD credit (84.00 NZD)' },
  ]);
  assert.equal(reconciledWords(plan, names), 'These bank reconciliation records will no longer agree with the books: 1000 Bank to 30 Apr 2026.');
  assert.equal(
    sideWords({ side: 'payable', file: money('100'), opening: money('300'), difference: money('-200') }, 2),
    'The unpaid bills carried in add up to 1.00, and the new payable figure is 3.00. They differ by 2.00.',
  );
  const usd = (amount: string) => money(amount, 'USD');
  assert.equal(
    sideWords({ side: 'receivable', file: usd('100'), opening: usd('300'), difference: usd('-200'), atHome: { file: money('170'), opening: money('510'), difference: money('-340') } }, 2),
    'The unpaid invoices carried in add up to 1.00 USD (1.70), and the new receivable figure is 3.00 USD (5.10). They differ by 2.00 USD (3.40).',
  );
  assert.match(
    sideWords({ side: 'receivable', file: usd('100'), opening: usd('100'), difference: usd('0'), atHome: { file: money('170'), opening: money('150'), difference: money('20') } }, 2),
    /They differ by 0\.00 USD \(0\.20\)\.$/,
  );
});

test('a refusal says what to do instead', () => {
  const [rests, locked, row] = correctionProblems(
    refused({ code: 'rests_on_it', value: '1020 bank line', on: '2026-05-02' }, { code: 'period_locked', value: '2026-03-31' }, { code: 'bad_amount', row: 3, column: 'debit' }),
    ['1000', '1020'],
    names,
  );
  assert.match(rests!, /^1020 Dollar account has a bank line on 2 May 2026 .*Take the coding of that entry back first, correct the opening balances, then code it again\.$/);
  assert.match(locked!, /locked through 31 Mar 2026.*Close the books.*journal/);
  assert.match(row!, /^1020 Dollar account, Debit: Enter an amount/);
  const [stays, takesNone] = correctionProblems(refused({ code: 'account_stopped', value: '1000' }, { code: 'account_stopped', row: 3, column: 'code' }), ['1000', '1020'], names);
  assert.match(stays!, /^1000 Bank is not in use, so its opening balance stays\./);
  assert.match(takesNone!, /^1020 Dollar account is not in use, so it takes no opening balance\./);
  assert.equal(correctionProblem(refused({ code: 'unchanged' }), zone, 'check'), 'Nothing was changed.');
  assert.match(correctionProblem(refused({ code: 'code_wrong' }), zone, 'save'), /^That code is not right\./);
  assert.match(correctionProblem(new ApiError(0, '', ''), zone, 'save'), /could not tell whether/);
});

const answering = (...answers: [status: number, body: unknown][]) => {
  const sent: [string, Record<string, unknown> | undefined][] = [];
  const api = new Api(async (path, init) => {
    sent.push([path, init.body ? JSON.parse(String(init.body)) : undefined]);
    const [status, body] = answers.shift()!;
    return new Response(JSON.stringify(body), { status });
  });
  return { api, store: new CorrectionStore(api), sent };
};

const plan = { date: found.date, replaces: 'first', changes: [], reconciled: [] };

test('the changes are checked first, then sent with what was checked, the reason and the code', async () => {
  const { store, sent } = answering([200, plan], [200, { key: 'k' }]);
  await store.save('nothing checked', '123456');
  await store.check(found.date, bookedLines(found, 2));
  await store.save('  late bill ', '123 456');
  assert.equal(store.step().kind, 'done');
  assert.equal(sent.length, 2);
  assert.match(sent[0]![0], /correction\?dryRun=true$/);
  assert.deepEqual(sent[1]![1], { ...sent[0]![1], replaces: 'first', reason: 'late bill', code: '123456' });
});

test('a save with no answer is looked up, and a refused one is shown', async () => {
  const lost = answering([200, plan], [502, {}], [409, refusal({ code: 'unchanged' })]);
  await lost.store.check(found.date, []);
  await lost.store.save('why', '1');
  assert.equal(lost.store.step().kind, 'done');
  for (const books of [[200, plan], [409, refusal({ code: 'opening_unbooked' })]] as const) {
    const unsure = answering([200, plan], [502, {}], [...books]);
    await unsure.store.check(found.date, []);
    await unsure.store.save('why', '1');
    assert.equal(unsure.store.step().kind, 'failed');
  }
});

test('a refusal about the code keeps what was checked, and the next code saves it', async () => {
  for (const about of ['code_wrong', 'code_wait', 'not_enrolled', 'authenticator_not_set_up']) {
    const { store, sent } = answering([200, plan], [409, refusal({ code: about })], [200, { key: 'k' }]);
    await store.check(found.date, bookedLines(found, 2));
    await store.save('why', '1');
    const step = store.step();
    assert.ok(step.kind === 'planned' && step.refused, about);
    await store.save('why', '2');
    assert.equal(store.step().kind, 'done');
    assert.deepEqual(sent[2]![1], { ...sent[1]![1], code: '2' });
  }
});

test('money that would leave a foreign line unnoticed is said, and a difference left on opening balances', () => {
  const home = { before: money('50000'), after: money('0'), difference: money('-50000') };
  const gone = { code: '1020', before: money('30000', 'USD'), after: money('0', 'USD'), difference: money('-30000', 'USD'), home };
  const changed = { ...plan, changes: [gone] };
  assert.deepEqual(droppedWords(changed, names), [
    '1020 Dollar account held 300.00 USD as booked and holds none now. If it did hold them that day, add the line back.',
  ]);
  const already = { ...gone, before: money('0', 'USD') };
  assert.deepEqual(droppedWords({ ...plan, changes: [already, { code: '1000', ...home }] }, names), []);
  const residue = { ...gone, after: money('100', 'USD'), home: { ...home, after: money('-2') } };
  assert.equal(changeRows({ ...plan, changes: [residue] }, names, 2)[0]!.after, '1.00 USD debit (0.02 NZD credit)');
  assert.equal(balancingWords({ ...plan, unbalanced: true }), 'Debits and credits differ, so the difference is on Opening balances.');
  assert.equal(balancingWords(changed), '');
});

test('each refusal of a correction has words of its own', () => {
  const codes = ['unchanged', 'no_opening', 'opening_changed', 'opening_unbooked', 'reversal_pending', 'period_locked', 'rests_on_it', 'opening_gst_moved', 'date_booked_since', 'items_after', 'account_stopped', 'bad_reason'];
  const words = codes.map((code) => correctionProblems(new ApiError(409, 'refused', '', [{ code, value: code === 'period_locked' ? '2026-05-01' : '1000 payment', on: '2026-05-01' }]), [], new Map())[0]!);
  assert.equal(new Set(words).size, codes.length);
  for (const said of words) assert.doesNotMatch(said, /undefined|Invalid|^$/);
});

test('a second save and a late answer change nothing, and a wrong answer is not shown', async () => {
  const twice = answering([200, plan], [200, { key: 'k' }]);
  await twice.store.check(found.date, []);
  await Promise.all([twice.store.save('why', '1'), twice.store.save('why', '1')]);
  assert.equal(twice.sent.length, 2);
  const late = answering([200, plan]);
  const checking = late.store.check(found.date, []);
  late.store.forget();
  await checking;
  assert.equal(late.store.step().kind, 'editing');
  const api = new Api(async () => new Response(JSON.stringify({ ...found, rows: [{ code: '1000', side: 'debit' }] })));
  await assert.rejects(correctable(api), ApiError);
});

test('the page loads what is booked, and an answer of another shape is not used', async () => {
  const chart = [200, { accounts: [] }] as const;
  const loaded = answering([200, found], [...chart]);
  await loaded.store.load();
  assert.equal(loaded.store.booked().kind, 'ready');
  const broken = answering([200, { ...found, rows: [{ code: '1000', side: 'debit', amount: money('12.50') }] }], [...chart]);
  await broken.store.load();
  assert.equal(broken.store.booked().kind, 'failed');
  const unplanned = answering([200, { replaces: 'first', changes: [] }]);
  await unplanned.store.check(found.date, []);
  assert.equal(unplanned.store.step().kind, 'failed');
  await assert.rejects(readOpening(answering([200, { opening: null, sends: true, corrected: null }]).api), ApiError);
});

test('a refusal to read says nothing twice, and a lost save gives its reference', () => {
  assert.equal(correctionProblem(refused({ code: 'no_opening' }), zone, 'load'), '');
  assert.match(correctionProblem(new ApiError(403, 'forbidden', ''), zone, 'load'), /not allowed/);
  assert.match(correctionProblem(new ApiError(502, 'internal', 'r7'), zone, 'save'), /Reference: r7$/);
});
