import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Database } from '../database/database.ts';
import { reportLines } from '../countries/nz/report-lines.ts';
import { askedAbout, nameOnly, placed, reportLineAccounts, setReportLine, type Placed } from './lines.ts';

const account = (name: string, type: string, more: Partial<Placed> = {}) => ({ name, type, role: null, bank: false, reportLine: null, ...more });

const found = (name: string, type: string, more?: Partial<Placed>) => {
  const { line, chosen, given, suggested } = placed(account(name, type, more), reportLines);
  return [line, chosen, given, suggested];
};

test('an account with no line is counted in the usual one, and its name may suggest another', () => {
  assert.deepEqual(found('Public liability insurance', 'expense'), ['other_expenses', false, false, 'insurance']);
  assert.deepEqual(found('Accumulated depreciation, vehicles', 'asset'), ['other_current_assets', false, false, 'vehicles']);
  assert.deepEqual(found('Interest', 'income'), ['sales', false, false, 'interest_received']);
  assert.deepEqual(found('Interest', 'expense'), ['other_expenses', false, false, 'interest_expense']);
  assert.deepEqual(found('Shareholder salaries', 'expense'), ['other_expenses', false, false, 'associated_remuneration']);
  assert.deepEqual(found('Sundries', 'expense'), ['other_expenses', false, false, null]);
  assert.deepEqual(found('Everyday cheque', 'asset'), ['other_current_assets', false, false, 'bank']);
  assert.deepEqual(found('Savings', 'asset'), ['other_current_assets', false, false, 'bank']);
  assert.deepEqual(found('Term deposit savings', 'asset'), ['other_current_assets', false, false, 'term_deposits']);
  assert.deepEqual(found('Bank fees', 'expense'), ['other_expenses', false, false, null]);
});

test('a chosen line and one that comes from what the account is are not suggested over', () => {
  assert.deepEqual(found('Insurance', 'expense', { reportLine: 'other_expenses' }), ['other_expenses', true, false, null]);
  assert.deepEqual(found('Car account', 'asset', { bank: true }), ['bank', false, true, null]);
  assert.deepEqual(found('Trade debtors', 'asset', { role: 'receivable' }), ['receivables', false, true, null]);
  assert.deepEqual(found('Plant hire clearing', 'asset', { role: 'gateway_clearing' }), ['other_current_assets', false, false, 'plant']);
  const general = (reportLine: string | null) => placed(account('Spare', 'asset', { reportLine }), reportLines).general;
  assert.deepEqual([general('other_current_assets'), general('plant'), general(null)], [true, false, false]);
});

test('the opening balances account counts by its use and is not asked about', () => {
  const opening = account('Opening balances', 'equity', { role: 'opening_balances' });
  assert.deepEqual(found('Opening balances', 'equity', { role: 'opening_balances' }), ['equity', false, true, null]);
  const asked = (more: Partial<Placed & { unused: boolean }> = {}) => askedAbout({ ...opening, unused: false, ...more }, reportLines);
  assert.deepEqual([asked(), asked({ reportLine: 'equity' }), asked({ reportLine: 'drawings' })], [false, false, true]);
  assert.deepEqual([asked({ role: null }), asked({ role: null, unused: true })], [true, false]);
});

test('the list to choose report lines from leaves the opening balances account out', async () => {
  const rows = [
    { ...account('Opening balances', 'equity', { role: 'opening_balances' }), code: 'OPENING', unused: false },
    { ...account('Sundries', 'expense'), code: '500', unused: false },
  ];
  const query = async (text: string) => ({ rows: /^SELECT country/.test(text) ? [{ country: 'NZ' }] : rows });
  const books = { withTenant: async (_: string, work: (client: object) => unknown) => work({ query }) } as unknown as Database;
  const listed = await reportLineAccounts(books, 't');
  assert.deepEqual('accounts' in listed && listed.accounts.map(({ code }) => code), ['500']);
});

test('every hint names a line of the country', () => {
  const keys = new Set(reportLines.lines.map(({ key }) => key));
  assert.deepEqual(reportLines.hints.filter(([key]) => !keys.has(key)), []);
});

test('a line counts as taken from the name only for an added account nobody has chosen for', () => {
  const named = (more: object = {}) => nameOnly({ ...account('Owner drawings', 'equity', { reportLine: 'drawings' }), added: true, lineSet: false, ...more }, reportLines);
  assert.deepEqual([named(), named({ lineSet: true }), named({ added: false }), named({ reportLine: 'equity' }), named({ reportLine: null })], [true, false, false, false, false]);
});

test('keeping a line that came from the name is recorded, and keeping any other line is not', async () => {
  const kept = async (lineSet: boolean) => {
    const sent: string[] = [];
    const query = async (text: string) => {
      sent.push(text);
      if (/^SELECT country/.test(text)) return { rows: [{ country: 'NZ' }] };
      if (/^SELECT \*/.test(text)) return { rows: [{ subject: 'a', added: true, lineSet }] };
      return { rows: /^SELECT id, name/.test(text) ? [{ id: 'a', name: 'Owner drawings', type: 'equity', reportLine: 'drawings' }] : [] };
    };
    const books = { withTenant: async (_: string, work: (client: object) => unknown) => work({ query }) } as unknown as Database;
    const answer = await setReportLine(books, 't', { code: '3030', line: 'drawings' }, { by: { user: 'u' } as never, now: new Date(0) });
    return [answer, sent.some((text) => /INSERT INTO events/.test(text)), sent.some((text) => /^UPDATE accounts/.test(text))];
  };
  assert.deepEqual(await kept(false), [{ changed: true }, true, false]);
  assert.deepEqual(await kept(true), [{ changed: false }, false, false]);
});
