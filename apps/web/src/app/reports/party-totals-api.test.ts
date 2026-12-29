import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Api } from '../api.ts';
import { partyTotals, partyTotalsExport } from './reports-api.ts';
import { reportProblem } from './report-texts.ts';
import { ApiError } from '../api.ts';

const nzd = (amount: string) => ({ amount, currency: 'NZD' });
const side = { rows: [{ name: null, period: nzd('5'), year: nzd('9') }], total: { period: nzd('5'), year: nzd('9') } };
const answer = {
  from: '2026-05-01',
  to: '2026-05-31',
  yearFrom: '2026-04-01',
  currency: 'NZD',
  decimals: 2,
  sales: side,
  spending: side,
  unconverted: [],
  unsettled: { count: 0, total: 0, postings: [] },
  final: false,
  closedThrough: null,
};
const paths: string[] = [];
const asked = { from: '2026-05-01', to: '2026-05-31' };
const answering = (body: unknown, given = asked) => partyTotals({ get: async (path: string) => (paths.push(path), body) } as unknown as Api, given);

test('an answer for another period, or with money that is not in the books currency, is refused', async () => {
  assert.equal((await answering(answer)).sales.total.year.amount, '9');
  await answering(answer, { from: '', to: '' });
  assert.deepEqual(paths, ['/api/reports/party-totals?from=2026-05-01&to=2026-05-31', '/api/reports/party-totals']);
  for (const wrong of [
    { to: '2026-05-30' },
    { yearFrom: undefined },
    { sales: { ...side, total: { period: nzd('5'), year: { amount: '9', currency: 'USD' } } } },
    { spending: { ...side, rows: [{ name: 'Cafe', period: nzd('1.5'), year: nzd('9') }] } },
    { unconverted: undefined },
    { decimals: 7 },
    { final: undefined },
    { unsettled: { count: 0 } },
  ]) {
    await assert.rejects(answering({ ...answer, ...wrong }), /bad_answer/, JSON.stringify(wrong));
  }
});

test('the download covers the period on the page, and an imported year is refused in words', () => {
  assert.equal(partyTotalsExport(asked), '/api/reports/party-totals/export?from=2026-05-01&to=2026-05-31');
  assert.equal(reportProblem(new ApiError(422, 'refused', '', [{ code: 'imported_year' }])), 'An imported year has no entries, so this report cannot be made for it. Choose a period after the imported years.');
});
