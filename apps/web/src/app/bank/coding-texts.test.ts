import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError } from '../api.ts';
import { gaveUp } from '../look-again.ts';
import { codingProblems, stillWaiting, filledText, notTakenBack, unfinishedText, codedSideText, transferPlanText, waitingSideText, partWords } from './coding-texts.ts';

test('a line that could not be taken back says so, unless the ledger already has the opposite entry', () => {
  assert.equal(notTakenBack('PERIOD_LOCKED through 2026-01-31'), 'It could not be taken back: the period is closed, up to 31 Jan 2026. The line is still coded.');
  assert.equal(notTakenBack('ALREADY_REVERSED by x'), 'The ledger already has the opposite entry, but the line still shows as coded. Tell the person who runs the server.');
  assert.match(notTakenBack(null), /the ledger did not take it\. The line is still coded/);
  assert.match(notTakenBack('SOMETHING_NEW'), /still coded\. Tell the person who runs the server this code: SOMETHING_NEW\.$/);
});

test('a refusal to code says what to do, and an unknown one gives its code', () => {
  const said = (code: string) => codingProblems(new ApiError(409, 'conflict', 'r', [{ code }]), true)[0];
  assert.equal(said('already_reversed'), 'The ledger already has this as taken back, and will not do it twice. Tell the person who runs the server.');
  assert.equal(said('something_new'), 'The books do not take this. Tell the person who runs the server this code: something_new.');
});

test('a refusal about what a part pays or its GST code says invoice or bill and GST code', () => {
  const said = (code: string) => codingProblems(new ApiError(409, 'conflict', 'r', [{ code }]), true)[0];
  assert.equal(said('unknown_document'), 'This invoice or bill is no longer open.');
  assert.equal(said('twice'), 'The same invoice or bill is in two parts.');
  assert.equal(said('paid_already'), 'This invoice or bill is paid already.');
  assert.equal(said('tax-reason'), 'Choose the reason that goes with this GST code.');
  assert.equal(said('not-registered'), 'No GST code applies on this date.');
  assert.equal(unfinishedText({ row: 1, field: 'settles' }, 2, false), 'Enter how much of the invoice or bill this pays, in its own currency.');
  assert.equal(unfinishedText({ row: 1, field: 'tax' }, 2, false), 'Choose a GST code.');
  assert.match(filledText({ date: '2026-03-02', text: 'RENT' }, 2026), /^GST code as last used with this account/);
  assert.equal(filledText({ usual: 'wages and salaries' }, 2026), 'Usual for wages and salaries. Change it if this one differs.');
});

test('the other side of a transfer is told by day and account, and whether what will be booked joins it', () => {
  const transfers = { accounts: [{ code: '120', name: 'Savings', currency: 'NZD' }], waiting: [], coded: [] };
  const side = { line: 'w', account: '120', date: '2026-10-03' };
  assert.equal(waitingSideText(transfers, side, 500n, 2026), 'This looks like the other side of the transfer of 3 Oct from Savings.');
  assert.equal(waitingSideText(transfers, side, -500n, 2026), 'This looks like the other side of the transfer of 3 Oct to Savings.');
  assert.equal(
    codedSideText(transfers, { ...side, coded: { code: '6300', name: 'Travel' } }, 2026),
    'A line of the same amount on 3 Oct in Savings is coded to 6300 Travel. If that was this transfer, code it again as one.',
  );
  assert.equal(transferPlanText({ code: '120', name: 'Savings' }, 2026), 'No line in 120 Savings is coded as the other side of this transfer yet.');
  assert.equal(transferPlanText({ code: '120', name: 'Savings', otherSide: '2026-10-03' }, 2026), 'This is the other side of the transfer of 3 Oct in 120 Savings.');
  const part = { code: '120', name: 'Savings', otherSide: '2026-10-03', stillOnTheWay: { amount: '40000', currency: 'USD' } };
  assert.equal(transferPlanText(part, 2026), 'This is part of the transfer of 3 Oct in 120 Savings. USD 400.00 is still on the way after it.');
});

test('what is refused about a transfer is said about the accounts, and not about other parts', () => {
  const choices = { registered: false, taxCodes: [], accounts: [], documents: [], last: null };
  const part = { find: '', tax: '', reason: '', supplyInfo: '' as const, amount: '', settles: '', payout: '', taken: '', fee: '', feeAccount: '' };
  const moved = { ...part, pays: { transfer: '120' } };
  const said = (parts: typeof moved[], code: string) => partWords(choices, parts)(code);
  assert.match(said([moved, moved], 'bad_parts')!, /whole line, in one part/);
  assert.equal(said([moved], 'bad_parts'), undefined);
  const refused = ['same_account', 'other_currency', 'no_other_side'].map((code) => ({ code }));
  assert.deepEqual(codingProblems(new ApiError(409, 'refused', 'r', refused), false), [
    'This line is of that account. Choose your other account.',
    'The two accounts have different currencies. Record this as a conversion instead.',
    'That line is no longer waiting as the other side. Choose again.',
  ]);
});

test('only a booking still waiting after the last retry is for the person who runs the server', () => {
  const problems = ['The server was busy. Try again in a moment.'];
  assert.equal(stillWaiting(problems, true, false), problems);
  assert.equal(stillWaiting(problems, false, true), problems);
  assert.equal(stillWaiting(problems, undefined, true), problems);
  assert.deepEqual([4, 5].map(gaveUp), [false, true]);
  assert.deepEqual(stillWaiting(problems, true, true), ['The booking before it is still on its way to the ledger. Ask the person who runs the server.']);
});
