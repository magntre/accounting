import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api } from '../api.ts';
import { OpeningStore } from './opening-state.ts';
import { pointsToChart, pointsToOpening, openingGstSentence } from '../missing-role-texts.ts';
import { gstProblem, problem } from './opening-texts.ts';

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

const gst = { date: plan.date, carried: money('1500'), held: money('0'), difference: money('1500'), tax: { code: '820', balance: money('0'), opened: false }, unpaid: '835', opening: { code: '900', balance: money('0') } };

function unsettled(status = 200, code = 'difference', landed = status === 200) {
  const posts: unknown[] = [];
  let moved = false;
  const api = new Api(async (path, init) => {
    if (path === '/api/accounts') return Response.json({ accounts: [] });
    if (init.method === 'GET') return Response.json({ opening, sends: false, gst: moved ? null : gst });
    posts.push([path, JSON.parse(String(init.body))]);
    moved = landed;
    return Response.json(status === 200 ? {} : { error: { code: 'refused', details: [{ code }] } }, { status });
  });
  return { store: new OpeningStore(api), posts };
}

const shownGst = (store: OpeningStore) => {
  const now = store.entry();
  return now.kind === 'ready' ? now.gst : undefined;
};

test('the move is sent once with the difference shown, and is done only when the page has read it back', async () => {
  const { store, posts } = unsettled();
  await store.load();
  assert.deepEqual(shownGst(store), gst);
  const first = store.settle('1500', 'tax');
  await store.settle('1500', 'tax');
  assert.equal(store.settling().kind, 'sending');
  await first;
  assert.deepEqual(posts, [['/api/opening/gst', { difference: '1500', from: 'tax' }]]);
  assert.equal(store.settling().kind, 'done');
  assert.equal(shownGst(store), null);
});

test('a refused move says why and shows what still waits', async () => {
  for (const [status, code, said] of [
    [422, 'difference', 'The amounts have changed since they were shown. Look at them again.'],
    [422, 'settled', 'This is settled already.'],
    [403, 'forbidden', 'You are not allowed to do this. Ask an owner of the books.'],
    [500, 'internal', 'We could not tell whether it was booked. Reload the page to see what the books hold.'],
    [422, 'other', 'Nothing was booked.'],
  ] as const) {
    const { store } = unsettled(status, code);
    await store.settle('1500', 'tax');
    const now = store.settling();
    assert.equal(now.kind === 'failed' && gstProblem(now.error), said);
    assert.deepEqual(shownGst(store), gst);
  }
});

test('a move is taken back by its key, and an unanswered taking back is not called a move', async () => {
  const { store, posts } = unsettled();
  await store.takeBack('acc:opening-added/1');
  assert.deepEqual(posts, [['/api/opening/gst/undo', { key: 'acc:opening-added/1' }]]);
  assert.deepEqual(store.settling(), { kind: 'done', back: true });
  const failing = unsettled(500, 'internal').store;
  await failing.takeBack('acc:opening-added/1');
  assert.equal(failing.settling().kind, 'failed');
  const lost = unsettled(500, 'internal', true).store;
  await lost.load();
  await lost.takeBack('acc:opening-added/1');
  assert.equal(lost.settling().kind, 'failed');
  const refused = unsettled(422, 'difference').store;
  await refused.takeBack('acc:opening-added/1');
  const now = refused.settling();
  assert.equal(now.kind === 'failed' && now.back && gstProblem(now.error), 'The amounts have changed since they were shown. Look at them again.');
});

test('an answer whose unpaid GST lacks an amount is not shown', async () => {
  const answer = (body: object) => new OpeningStore(new Api(async (path) => Response.json(path === '/api/accounts' ? { accounts: [] } : { opening: null, sends: false, gst: body })));
  const bad = answer({ ...gst, difference: undefined });
  await bad.load();
  assert.equal(bad.entry().kind, 'failed');
  const needs = answer({ needs: 'tax_pending' });
  await needs.load();
  assert.deepEqual(shownGst(needs), { needs: 'tax_pending' });
});

test('a refusal for unsettled GST links to the opening page only', () => {
  assert.equal(pointsToOpening(openingGstSentence), true);
  assert.equal(pointsToChart(openingGstSentence), false);
});

test('a booking whose answer was lost is called booked only once the books hold it', async () => {
  const other = { ...opening, lines: opening.lines.map((line) => ({ ...line, amount: money('1') })) };
  for (const [holds, kind] of [[opening, 'booked'], [null, 'failed'], [other, 'failed']] as const) {
    let booked = false;
    const api = new Api(async (path, init) => {
      if (path === '/api/accounts') return Response.json({ accounts: [] });
      if (init.method === 'GET') return Response.json({ opening: booked ? holds : null, sends: true });
      if (path.endsWith('dryRun=true')) return Response.json(plan);
      booked = true;
      throw new TypeError('lost');
    });
    const store = new OpeningStore(api);
    await store.check(new Blob(['x']), plan.date);
    await store.confirm();
    assert.equal(store.booking().kind, kind);
  }
});

test('a settlement whose answer was lost is done only once nothing is left to settle', async () => {
  for (const [left, kind] of [[undefined, 'done'], [{ needs: 'tax' }, 'failed']] as const) {
    let sent = false;
    const api = new Api(async (path, init) => {
      if (path === '/api/accounts') return Response.json({ accounts: [] });
      if (init.method === 'GET') return Response.json({ opening, sends: true, gst: sent ? left : { needs: 'tax' } });
      sent = true;
      throw new TypeError('lost');
    });
    const store = new OpeningStore(api);
    await store.load();
    await store.settle('100', 'tax');
    assert.equal(store.settling().kind, kind);
  }
});
