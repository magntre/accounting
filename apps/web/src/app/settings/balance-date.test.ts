import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api } from '../api.ts';
import { lastChangeWords, BalanceDateStore } from './balance-date-state.ts';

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
    [{ code: 'tax_periods', value: '2,3' }, 'Your GST periods do not end on this balance date. These fit them: the end of February, 31 March. For another, choose below how often you file from then, and both are saved together.'],
    [{ code: 'tax_booked', value: '2026-07-10' }, 'Tax is booked or a GST return is filed up to 10 Jul 2026. Choose a later year end.'],
    [{ code: 'tax_later' }, 'A later change to your GST periods is recorded. Take it back on the GST page first.'],
  ] as const) {
    const { store } = page(booked, () => Response.json({ error: { code: 'refused', details: [detail] } }, { status: 400 }));
    await store.load();
    await store.pick(6);
    store.approve(true);
    assert.deepEqual(store.preview(), { kind: detail.code === 'tax_periods' ? 'asks' : 'refused', words: said });
    assert.equal(store.ready(), false);
  }
});

test('the last change is taken back by its start day, and the approval recorded later', async () => {
  const { calls, store } = page({ ...booked, last: { from: '2026-04-01', was: 3, withPeriods: false }, unapproved: true }, () => Response.json({}));
  await store.load();
  await store.takeBack();
  await store.recordApproval();
  assert.deepEqual(calls.filter((call) => call.startsWith('POST')), [
    'POST /api/balance-date/take-back {"from":"2026-04-01"}',
    'POST /api/balance-date/approval {}',
  ]);
  assert.equal(store.saved(), true);
});

test('the last change says when taking it back changes the GST periods back too', () => {
  const last = { from: '2026-04-01', was: 3 };
  assert.match(lastChangeWords({ ...last, withPeriods: true }), /taking it back changes them back too\.$/);
  assert.doesNotMatch(lastChangeWords({ ...last, withPeriods: false }), /GST/);
});

test('a take back that something depends on says what to undo first', async () => {
  const { store } = page({ ...booked, last: { from: '2026-04-01', was: 3, withPeriods: false } }, () =>
    Response.json({ error: { code: 'refused', details: [{ code: 'books_closed', value: '2026-05-31' }] } }, { status: 400 }),
  );
  await store.load();
  await store.takeBack();
  assert.equal(store.refused(), 'The books are closed up to 31 May 2026. Reopen them first.');
});

test('a take back with no way on says so, and points to GST only where the registration can be taken back', async () => {
  const registered = 'Your GST registration was recorded with periods that do not end on the old balance date.';
  for (const [code, said, link] of [
    ['tax_changes_kept', 'Your GST periods were changed later, and tax is booked or a return is filed on them up to 30 Sep 2027. This change stays.', false],
    ['tax_registration', `${registered} This change stays, unless the registration itself was wrong.`, true],
    ['tax_registration_kept', `${registered} This change stays.`, false],
  ] as const) {
    const { store } = page({ ...booked, last: { from: '2026-04-01', was: 3, withPeriods: false } }, () =>
      Response.json({ error: { code: 'refused', details: [{ code, value: '2027-09-30' }] } }, { status: 400 }),
    );
    await store.load();
    await store.takeBack();
    assert.deepEqual([store.refused(), store.registrationRefused()], [said, link]);
  }
});

test('periods that do not end on the new date are changed with it, after the dates are shown and confirmed', async () => {
  const gst = {
    last: { start: '2026-04-01', end: '2026-06-30', due: '2026-07-28' },
    periods: [{ start: '2026-07-01', end: '2026-08-31' }, { start: '2026-09-01', end: '2026-10-31' }],
    due: '2026-09-28',
  };
  const answers = [
    Response.json({ error: { code: 'refused', details: [{ code: 'tax_periods', value: '3' }] } }, { status: 400 }),
    Response.json({ from: '2026-04-01', year: { from: '2026-04-01', to: '2026-06-30' }, gst }),
    Response.json({}),
  ];
  const { calls, store } = page(booked, () => answers.shift()!);
  await store.load();
  await store.pick(6);
  assert.equal(store.joining(), true);
  await store.pickFiling(2);
  const shown = store.preview();
  assert.deepEqual(shown.kind === 'planned' && shown.gst, [
    'Your GST period 1 Apr 2026 to 30 Jun 2026 is cut short. Its return is due 28 Jul 2026. Inland Revenue may tell you other dates.',
    'From 1 Jul 2026 you file every two months: 1 Jul 2026 to 31 Aug 2026, then 1 Sep 2026 to 31 Oct 2026, and so on. The first of these returns is due 28 Sep 2026.',
    'If you pay provisional tax, the dates you pay it may change.',
  ]);
  store.approve(true);
  assert.equal(store.ready(), false);
  store.confirm(true);
  answers.unshift(Response.json({ from: '2026-04-01', year: { from: '2026-04-01', to: '2026-06-30' }, gst }));
  await store.pickFiling(2);
  assert.equal(store.confirmed(), false);
  store.confirm(true);
  await store.save();
  assert.equal(calls[4], 'POST /api/balance-date {"month":6,"lastEnd":"2026-03-31","gst":{"filingMonths":2,"confirmed":true},"approved":true}');
  assert.equal(store.joining(), false);
});
