import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api } from '../api.ts';
import { OpeningStore } from './opening-state.ts';
import { problem } from './opening-texts.ts';

const money = (amount: string) => ({ amount, currency: 'NZD' });
const lines = [{ code: '1000', side: 'debit', amount: money('150000') }];
const plan = { date: '2026-03-31', lines, debits: money('150000'), credits: money('0'), difference: money('150000') };
const opening = { date: plan.date, state: 'booked', entryId: 'e-1', refusal: null, reversed: false, lines };

function books(booking: { status: number; body: object } = { status: 200, body: { opening } }) {
  const calls: string[] = [];
  let booked = false;
  const api = new Api(async (path, init) => {
    calls.push(`${init.method} ${path}`);
    if (path === '/api/accounts') return Response.json({ accounts: [{ code: '1000', name: 'Everyday account', type: 'asset' }] });
    if (init.method === 'GET') return Response.json({ opening: booked ? opening : null, sends: true });
    if (path.endsWith('dryRun=true')) return Response.json(plan);
    booked = booking.status === 200;
    return Response.json({ sends: true, ...booking.body }, { status: booking.status });
  });
  return { store: new OpeningStore(api), calls };
}

test('a file is checked, then booked with the difference that was shown, then read back', async () => {
  const { store, calls } = books();
  await store.check(new Blob(['code,debit,credit\n']), plan.date);
  await store.confirm();
  assert.deepEqual(calls.slice(0, 2), ['POST /api/opening?date=2026-03-31&dryRun=true', 'POST /api/opening?date=2026-03-31&difference=150000']);
  assert.equal(store.booking().kind, 'booked');
  const now = store.entry();
  assert.equal(now.kind === 'ready' && now.entry?.state, 'booked');
  assert.equal(now.kind === 'ready' && now.names.get('1000'), 'Everyday account');
});

test('nothing is booked without a check, or once the check is forgotten', async () => {
  const { store, calls } = books();
  await store.confirm();
  await store.check(new Blob(['x']), plan.date);
  store.forget();
  await store.confirm();
  assert.equal(calls.length, 1);
});

test('an older check that answers late does not replace a newer one', async () => {
  const waiting: ((response: Response) => void)[] = [];
  const store = new OpeningStore(new Api(() => new Promise((resolve) => waiting.push(resolve))));
  const arrived = async (count: number) => {
    for (let turn = 0; turn < 100 && waiting.length < count; turn++) await new Promise((resolve) => setImmediate(resolve));
    assert.equal(waiting.length, count);
  };
  const older = store.check(new Blob(['x']), '2026-03-30');
  await arrived(1);
  const newer = store.check(new Blob(['x']), plan.date);
  await arrived(2);
  waiting[1]!(Response.json(plan));
  await newer;
  waiting[0]!(Response.json({ ...plan, date: '2026-03-30' }));
  await older;
  const now = store.booking();
  assert.equal(now.kind === 'checked' && now.plan.date, plan.date);
});

test('a booking that may have reached the server is not called a failure to book', async () => {
  const { store } = books({ status: 500, body: { error: { code: 'internal' } } });
  await store.check(new Blob(['x']), plan.date);
  await store.confirm();
  const now = store.booking();
  assert.equal(now.kind === 'failed' && problem(now.step, now.error), 'We could not tell whether the balances were booked. Reload the page to see what the books hold.');
});

test('a refused booking keeps the reason and reads what the books hold', async () => {
  const { store, calls } = books({ status: 409, body: { error: { code: 'conflict', details: [{ code: 'opening_exists' }] } } });
  await store.check(new Blob(['x']), plan.date);
  await store.confirm();
  const now = store.booking();
  assert.equal(now.kind === 'failed' && `${now.step} ${now.error.details[0]?.code}`, 'book opening_exists');
  assert.ok(calls.includes('GET /api/opening'));
});

const answering = (body: object) => new OpeningStore(new Api(async (path) => Response.json(path === '/api/accounts' ? { accounts: [] } : body)));

test('a plan without a date or whole minor units in strings is a failure', async () => {
  for (const wrong of [{ difference: money('1.5') }, { difference: { amount: 150000, currency: 'NZD' } }, { date: undefined }]) {
    const store = answering({ ...plan, ...wrong });
    await store.check(new Blob(['x']), plan.date);
    const now = store.booking();
    assert.equal(now.kind === 'failed' && now.error.code, 'bad_answer');
  }
});

test('an entry with an unknown state or side is a failure', async () => {
  for (const wrong of [{ state: 'queued' }, { lines: [{ ...lines[0], side: 'left' }] }]) {
    const store = answering({ opening: { ...opening, ...wrong }, sends: true });
    await store.load();
    const now = store.entry();
    assert.equal(now.kind === 'failed' && now.error.code, 'bad_answer');
  }
});

test('an answer that does not say whether entries are sent is a failure', async () => {
  for (const sends of [undefined, 'yes']) {
    const store = answering({ opening, sends });
    await store.load();
    const now = store.entry();
    assert.equal(now.kind === 'failed' && now.error.code, 'bad_answer');
  }
});
