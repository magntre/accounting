import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api } from '../api.ts';
import { BalanceDateStore } from './balance-date-state.ts';

const words = { approved: 'Approved.', ask: 'Ask first.', joined: 'Joined.' };
const booked = { month: 3, first: false, ends: ['2026-03-31', '2027-03-31'], lastEnd: '2026-03-31', usual: 3, words, last: null, unapproved: false };

function page(choice: object, answer: (path: string) => Response = () => Response.json({ from: '2026-04-01', year: { from: '2026-04-01', to: '2026-06-30' } })) {
  const calls: string[] = [];
  const api = new Api(async (path, init) => {
    calls.push(`${init?.method} ${path} ${init?.body ?? ''}`.trim());
    return init?.method === 'GET' ? Response.json(choice) : answer(path);
  });
  return { calls, store: new BalanceDateStore(api) };
}

test('a change starts after the last past year end, says the short year and needs the approval tick', async () => {
  const { calls, store } = page(booked);
  await store.load();
  assert.equal(store.lastEnd(), '2026-03-31');
  await store.pick(6);
  assert.deepEqual(store.preview(), { kind: 'planned', words: 'The year after that is short: 1 Apr 2026 to 30 Jun 2026. Years after it end on 30 June.' });
  assert.equal(store.ready(), false);
  await store.save();
  store.approve(true);
  assert.equal(store.ready(), true);
  await store.save();
  assert.deepEqual(calls.slice(1, -1), [
    'POST /api/balance-date/plan {"month":6,"lastEnd":"2026-03-31"}',
    'POST /api/balance-date {"month":6,"lastEnd":"2026-03-31","approved":true}',
  ]);
  assert.equal(store.saved(), true);
});

test('the first choice sends no year end and may go on before approval', async () => {
  const { calls, store } = page({ ...booked, first: true, ends: [] }, () => Response.json({ from: '1900-01-01', year: null }));
  await store.load();
  await store.pick(6);
  assert.equal(store.asksApproval(), true);
  assert.equal(store.ready(), true);
  await store.save();
  assert.equal(calls[2], 'POST /api/balance-date {"month":6,"approved":false}');
});

test('a refusal says why and nothing can be saved', async () => {
  for (const [detail, said] of [
    [{ code: 'year_final', value: '2027-03-31' }, 'The year to 31 Mar 2027 is marked final. Choose a later year end, or take the mark back.'],
    [{ code: 'tax_periods', value: '2,3' }, 'Your GST periods do not end on this balance date. These fit them: the end of February, 31 March. There is no page yet for changing GST periods.'],
  ] as const) {
    const { store } = page(booked, () => Response.json({ error: { code: 'refused', details: [detail] } }, { status: 400 }));
    await store.load();
    await store.pick(6);
    store.approve(true);
    assert.deepEqual(store.preview(), { kind: 'refused', words: said });
    assert.equal(store.ready(), false);
  }
});

test('the last change is taken back by its start day, and the approval recorded later', async () => {
  const { calls, store } = page({ ...booked, last: { from: '2026-04-01', was: 3 }, unapproved: true }, () => Response.json({}));
  await store.load();
  await store.takeBack();
  await store.recordApproval();
  assert.deepEqual(calls.filter((call) => call.startsWith('POST')), [
    'POST /api/balance-date/take-back {"from":"2026-04-01"}',
    'POST /api/balance-date/approval {}',
  ]);
  assert.equal(store.saved(), true);
});

test('a take back that something depends on says what to undo first', async () => {
  const { store } = page({ ...booked, last: { from: '2026-04-01', was: 3 } }, () =>
    Response.json({ error: { code: 'refused', details: [{ code: 'books_closed', value: '2026-05-31' }] } }, { status: 400 }),
  );
  await store.load();
  await store.takeBack();
  assert.equal(store.refused(), 'The books are closed up to 31 May 2026. Reopen them first.');
});
