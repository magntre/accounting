import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { YearEndKept, YearEndPage } from '../../../../../libs/api/src/routes.ts';
import { ApiError } from '../api.ts';
import { finalProblem, keptView, versionToSend } from './year-end-kept-view.ts';
import { typedEnding } from './year-end-view.ts';

const money = (amount: string) => ({ amount, currency: 'NZD' });
const version = (id: string, at: string, takenBack: YearEndKept['versions'][number]['takenBack'] = null) => ({ id, at, by: 'Ari', note: null, takenBack });
const none: YearEndKept = { versions: [], final: null, changed: [], holding: [] };
const page = (kept: Partial<YearEndKept> = {}, over: Partial<YearEndPage> = {}) => ({
  to: '2026-03-31',
  decimals: 2,
  checks: [{ key: 'profit', difference: money('0') }],
  look: [],
  changedWhileReading: false,
  kept: { ...none, ...kept },
  ...over,
}) as unknown as YearEndPage;

test('a version is dated in the books’ time zone, and the one compared with is named', () => {
  const view = keptView(page({ versions: [version('b', '2026-07-07T13:00:00.000Z', { at: '2026-07-08T00:00:00.000Z', by: 'Sam' }), version('a', '2026-07-01T00:00:00.000Z')], final: 'a' }), 'Pacific/Auckland', '2026-12-29');
  assert.deepEqual(view.versions.map(({ said, takenBack, counts }) => [said, takenBack, counts]), [
    ['Marked final on 8 Jul 2026 by Ari.', 'Taken back on 8 Jul 2026 by Sam.', false],
    ['Marked final on 1 Jul 2026 by Ari.', '', true],
  ]);
  assert.equal(view.unchanged, 'No box has changed since it was marked final on 1 Jul 2026.');
  assert.deepEqual([view.since, view.blocked], ['', '']);
});

test('a changed box is shown then and now, with the accounts that moved', () => {
  const changed = [{ box: '2', name: 'Sales', then: money('100000'), now: money('125000'), accounts: [{ code: '200', name: 'Sales', then: null, now: money('25000') }] }];
  const view = keptView(page({ versions: [version('a', '2026-07-01T00:00:00.000Z')], final: 'a', changed }), 'UTC', '2026-12-29');
  assert.equal(view.since, 'Changed since it was marked final on 1 Jul 2026.');
  assert.deepEqual(view.changed, [{ box: '2', name: 'Sales', then: '1,000.00', now: '1,250.00', accounts: [{ code: '200', name: '200 Sales', then: 'None', now: '250.00' }] }]);
});

test('what stands in the way is said before the press, and a failed check is named but does not stop it', () => {
  const blocked = (kept: Partial<YearEndKept>, over: Partial<YearEndPage> = {}, now = '2026-12-29') => keptView(page(kept, over), 'UTC', now);
  assert.equal(blocked({}, {}, '2026-03-31').blocked, 'It can be marked final once the year has ended.');
  assert.match(blocked({}, { look: [{ key: 'no_report_line', account: null }] as unknown as YearEndPage['look'] }).blocked, /no report line/);
  const held = blocked({ holding: [{ what: 'Invoice INV-1', date: '2026-02-01', state: 'refused' }] });
  assert.match(held.blocked, /not in the ledger/);
  assert.deepEqual([held.holding, held.refused], [['Invoice INV-1, 1 Feb 2026: refused by the ledger'], true]);
  const failed = blocked({}, { checks: [{ key: 'balance', difference: money('-500') }] });
  assert.deepEqual([failed.blocked, failed.failed], ['', ['The check of assets less liabilities against equity is out by −5.00: that is kept with the figures.']]);
});

test('a version asked again keeps its id, and a changed note or year gets a new one', () => {
  const ids = ['a', 'b', 'c'];
  const next = () => ids.shift()!;
  const first = versionToSend(undefined, '2026-03-31', '  ', next);
  assert.deepEqual(first, { id: 'a', to: '2026-03-31' });
  assert.equal(versionToSend(first, '2026-03-31', '', next), first);
  const noted = versionToSend(first, '2026-03-31', ' Sent ', next);
  assert.deepEqual(noted, { id: 'b', to: '2026-03-31', note: 'Sent' });
  assert.equal(versionToSend(noted, '2026-03-31', 'Sent', next), noted);
  assert.equal(versionToSend(noted, '2025-03-31', 'Sent', next).id, 'c');
});

test('what is said back', () => {
  const said = (code: string) => finalProblem(new ApiError(400, 'refused', '', [{ code }]));
  assert.match(said('unbooked'), /not in the ledger/);
  assert.match(said('id_used'), /Press the button again/);
  for (const code of ['year_not_ended', 'no_report_line', 'changed_while_reading', 'too_many_versions', 'note', 'no_version']) assert.notEqual(said(code), said('unheard_of'), code);
  assert.match(keptView(page({}, { changedWhileReading: true }), 'UTC', '2026-12-29').blocked, /Press Show/);
  const boxes = (...typed: boolean[]) => ({ boxes: typed.map((each) => ({ box: '1', name: '', amount: null, accounts: [], ...(each && { typed: each }) })) });
  assert.deepEqual([typedEnding(boxes(true, true)), typedEnding(boxes(true)), typedEnding(boxes(true, false)), typedEnding(boxes(false))], [' and type them below.', ' and type it below.', ', and type those you can below.', '.']);
});
