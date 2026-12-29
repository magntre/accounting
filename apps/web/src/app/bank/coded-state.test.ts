import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api, ApiError } from '../api.ts';
import { answered, CodedStore, type CodedState } from './coded-state.ts';
import { undoProblems } from './coding-texts.ts';

type Coded = Extract<CodedState, { kind: 'coded' }>;

const entry = [{ code: '4000', name: 'Sales', side: 'credit', amount: { amount: '500', currency: 'NZD' } }];
const coding = (state = 'booked', undo: object | null = null) => ({ coding: { key: 'bank:b:1', state, refusal: null, contact: null, note: null, entry, undo } });

async function opened(reads: unknown[], undo: [number, unknown] = [200, { undo: { state: 'pending' } }], check: [number, unknown] = [200, {}]) {
  const sent: [string, unknown][] = [];
  const api = new Api(async (path, init) => {
    sent.push([path, init.body ? JSON.parse(String(init.body)) : undefined]);
    const [status, body] = path.includes('/undo') ? (path.endsWith('dryRun=true') ? check : undo) : [200, reads.length > 1 ? reads.shift() : reads[0]];
    return new Response(JSON.stringify(body), { status });
  });
  const store = new CodedStore(api, 'b');
  await store.load();
  return { store, sent, coded: () => store.state() as Coded };
}

const refusal = (status: number, code: string): [number, unknown] => [status, { error: { code: 'conflict', requestId: 'r', details: [{ code }] } }];

test('pressed twice it is asked once, and a lost or half answer can be pressed again', async () => {
  const twice = await opened([coding()]);
  await Promise.all([twice.store.takeBack(), twice.store.takeBack()]);
  assert.equal(twice.sent.filter(([path]) => path.endsWith('undo')).length, 1);
  for (const lost of [[503, {}], [200, {}]] as [number, unknown][]) {
    const { store, sent, coded } = await opened([coding()], lost);
    await store.takeBack();
    assert.equal(coded().problems.length, 1);
    await store.takeBack();
    assert.equal(sent.filter(([path]) => path.endsWith('undo')).length, 2);
  }
  const offline = await opened([coding()], [503, {}]);
  await offline.store.takeBack();
  assert.match(offline.coded().problems[0]!, /never taken back twice/);
});

test('a booked coding is taken back by its key, and the line is open once the reversal is booked', async () => {
  const { store, sent, coded } = await opened([coding(), coding('booked', { state: 'pending', refusal: null }), { coding: null }]);
  await store.takeBack();
  assert.deepEqual(sent[1], ['/api/bank/lines/b/coding/undo?dryRun=true', { key: 'bank:b:1' }]);
  assert.deepEqual(sent[2], ['/api/bank/lines/b/coding/undo', { key: 'bank:b:1' }]);
  assert.equal(coded().coding.undo?.state, 'pending');
  await store.load();
  assert.equal(store.state().kind, 'open');
});

test('a coding that moved meanwhile is read again, and any other refusal keeps what is shown', async () => {
  const moved = await opened([coding(), coding('pending')], refusal(409, 'coding_pending'));
  await moved.store.takeBack();
  assert.equal(moved.coded().coding.state, 'pending');
  assert.deepEqual(moved.coded().problems, ['The coding is not booked yet. Take it back once it is.']);
  const gone = await opened([coding(), { coding: null }], refusal(409, 'not_coded'));
  await gone.store.takeBack();
  assert.equal(gone.store.state().kind, 'open');
  const denied = await opened([coding()], [403, { error: { code: 'forbidden', requestId: 'r' } }]);
  await denied.store.takeBack();
  assert.deepEqual(denied.coded().problems, ['You are not allowed to take a coding back.']);
  assert.equal(denied.sent.length, 3);
});

test('a refused coding leaves the line open, and a half answer is a failure', async () => {
  assert.equal((await opened([coding('refused')])).store.state().kind, 'open');
  assert.equal((await opened([coding('booked', { state: 'booked', refusal: null })])).store.state().kind, 'open');
  assert.equal((await opened([{ coding: { key: 'k', state: 'booked' } }])).store.state().kind, 'failed');
  assert.equal((await opened([{ coding: { ...coding().coding, note: 5 } }])).store.state().kind, 'failed');
});

test('under a lock the day is shown first, and the second press names it', async () => {
  const moved = { bookedOn: '2026-04-01' };
  const { store, sent, coded } = await opened([coding(), { coding: null }], undefined, [200, { moved }]);
  await store.takeBack();
  assert.deepEqual(coded().moved, moved);
  assert.equal(sent.length, 2);
  await store.takeBack();
  assert.deepEqual(sent[2], ['/api/bank/lines/b/coding/undo?bookOn=2026-04-01', { key: 'bank:b:1' }]);
  assert.equal(store.state().kind, 'open');
});

test('a lost check says nothing was taken back, and a changed lock is checked again', async () => {
  const lost = await opened([coding()], undefined, [503, {}]);
  await lost.store.takeBack();
  assert.deepEqual(lost.coded().problems, ['Nothing was taken back. Press Take back again.']);
  const changed = await opened([coding()], refusal(400, 'book_on'), [200, { moved: { bookedOn: '2026-04-01' } }]);
  await changed.store.takeBack();
  await changed.store.takeBack();
  assert.equal(changed.coded().moved, undefined);
  assert.match(changed.coded().problems[0]!, /^What is closed has changed/);
});

test('a lock answered without a day is not undone', async () => {
  for (const moved of [null, {}, { bookedOn: 5 }]) {
    const { store, sent, coded } = await opened([coding()], undefined, [200, { moved }]);
    await store.takeBack();
    assert.equal(coded().problems.length, 1);
    assert.equal(sent.length, 2);
  }
});

test('a tax invoice got later is sent with the key of the coding', async () => {
  const { store, sent } = await opened([coding()]);
  await store.holdTaxInvoice('2026-07-31');
  assert.deepEqual(sent.at(-1), ['/api/bank/lines/b/coding/supply-info', { key: 'bank:b:1', heldOn: '2026-07-31' }]);
});

test('a tax invoice marked held by mistake is withdrawn with the key of the coding', async () => {
  const { store, sent } = await opened([coding()]);
  await store.withdrawTaxInvoice();
  assert.deepEqual(sent.at(-1), ['/api/bank/lines/b/coding/supply-info/withdraw', { key: 'bank:b:1' }]);
});

test('money that cannot be taken back or booked is explained in words, not in codes', () => {
  const refused = (code: string) => undoProblems(new ApiError(409, 'refused', 'r', [{ code }]))[0]!;
  for (const code of ['no_rate', 'no_role', 'unsettled', 'overdrawn', 'too_large', 'spent', 'refunded']) assert.doesNotMatch(refused(code), /the books do not take this/i, code);
  assert.equal(refused('spent'), 'Some of this money has been paid out since. Take those payments back first.');
});

test('asked again by itself, the coding is never shown as busy, and a lost answer keeps it shown', async () => {
  const reads: [number, unknown][] = [[200, coding('booked', { state: 'pending', refusal: null })], [503, {}], [200, coding('booked', { state: 'pending', refusal: null })], [200, coding('booked', { state: 'booked', refusal: null })]];
  const busy: (boolean | undefined)[] = [];
  const store: CodedStore = new CodedStore(new Api(async () => {
    const now = store.state();
    busy.push(now.kind === 'coded' ? now.busy : undefined);
    const [status, body] = reads.shift()!;
    return new Response(JSON.stringify(body), { status });
  }), 'b');
  await store.load();
  const shown = store.state() as Coded;
  assert.equal(await store.askAgain(), false);
  assert.deepEqual(store.state(), shown);
  assert.notEqual(store.state(), shown);
  assert.equal(await store.askAgain(), true);
  assert.equal((store.state() as Coded).busy, false);
  assert.equal(await store.askAgain(), true);
  assert.deepEqual(store.state(), { kind: 'open' });
  assert.equal(await store.askAgain(), false);
  assert.deepEqual(busy, [undefined, false, false, false]);
});

test('asked again by itself, a coding the ledger has refused leaves the line open', async () => {
  const answers = [coding('pending'), coding('refused')];
  const store = new CodedStore(new Api(async () => new Response(JSON.stringify(answers.shift()))), 'b');
  await store.load();
  assert.equal(await store.askAgain(), true);
  assert.deepEqual(store.state(), { kind: 'open' });
});

test('nothing is asked by itself while the coding is being read or changed', async () => {
  let asked = 0;
  const store = new CodedStore(new Api(() => (++asked === 1 ? Promise.resolve(new Response(JSON.stringify(coding('pending')))) : new Promise(() => {}))), 'b');
  await store.load();
  void store.load();
  assert.equal(await store.askAgain(), false);
  assert.equal(asked, 2);
});

test('a late answer does not replace what was read meanwhile', async () => {
  const held: ((body: unknown) => void)[] = [];
  const store = new CodedStore(new Api(() => new Promise((done) => held.push((body) => done(new Response(JSON.stringify(body)))))), 'b');
  const first = store.load();
  held[0]!(coding('pending'));
  await first;
  const asked = store.askAgain();
  const pressed = store.load();
  held[2]!(coding('booked'));
  await pressed;
  held[1]!(coding('pending'));
  assert.equal(await asked, false);
  assert.equal((store.state() as Coded).coding.state, 'booked');
});

test('what became of a waiting coding is said, and nothing is said while it still waits', () => {
  const read = (state: string, undo: object | null = null, gone?: boolean) => ({ ...coding(state, undo).coding, gone }) as unknown as Coded['coding'];
  const shown = (of: Coded['coding']): CodedState => ({ kind: 'coded', coding: of, problems: [], busy: false });
  const undoing = read('booked', { state: 'pending' });
  assert.equal(answered(undoing, { kind: 'open' }), 'Taken back. The line can be coded again.');
  assert.equal(answered(read('booked', { state: 'pending' }, true), { kind: 'open' }), 'Taken back.');
  assert.equal(answered(undoing, shown(undoing)), '');
  assert.equal(answered(read('pending'), shown(read('booked'))), 'Booked.');
  assert.equal(answered(read('pending'), shown(read('conflicted'))), '');
  assert.equal(answered(read('booked'), { kind: 'open' }), '');
});
