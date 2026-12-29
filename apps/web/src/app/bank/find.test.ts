import assert from 'node:assert/strict';
import { test } from 'node:test';
import { billedNote, fitting, found, matching, matchWords, options, payWords } from './find.ts';

const open = (id: string, number: string, amount: string) => ({
  id,
  kind: 'invoice' as const,
  number,
  party: 'Kowhai Cafe',
  date: '2026-03-01',
  outstanding: { amount, currency: 'NZD' },
});

const account = (code: string, name: string) => ({ code, name, type: 'income' as const, role: null });

const choices = {
  registered: true,
  taxCodes: [],
  accounts: [account('4000', 'Sales'), account('4100', 'Sales of services'), account('6100', 'Rent')],
  documents: [open('a', 'INV-4', '100'), open('b', 'INV-42', '900'), open('c', 'INV-7', '2500')],
  last: null,
};

const ids = (text: string, amount: bigint) => fitting(choices, { amount, text }).map((each) => each.id);

test('a document fits by the amount of the line or by its whole number in the text', () => {
  assert.deepEqual(ids('Payment inv-42 thanks', -2500n), ['b', 'c']);
  assert.deepEqual(ids('INV-420', 5n), []);
  assert.deepEqual(fitting({ ...choices, documents: [open('d', 'A.1', '700')] }, { amount: 5n, text: 'AB1' }), []);
});

test('typing a code or part of a name finds the one choice it can mean', () => {
  const all = options(choices, [choices.documents[2]!], { amount: 2500n, decimals: 2 });
  assert.equal(all[0]!.label, 'Invoice INV-7 Kowhai Cafe, 25.00 open');
  assert.equal(found(all, ' 4000 ')?.label, '4000 Sales');
  assert.equal(found(all, 'serv')?.label, '4100 Sales of services');
  assert.equal(found(all, 'rent')?.label, '6100 Rent');
  assert.equal(found(all, 'kowhai 42')?.label, 'Invoice INV-42 Kowhai Cafe, 9.00 open');
  for (const text of ['', 'sal', 'kowhai', 'nothing', '25', 'open']) assert.equal(found(all, text), undefined, text);
});

test('the account for money held for customers is not offered, having no screen for whose money it is', () => {
  const held = { code: '2220', name: 'Money held for customers', type: 'liability' as const, role: 'money_held' as const };
  const all = options({ ...choices, accounts: [...choices.accounts, held] }, [], { amount: 2500n, decimals: 2 });
  assert.equal(found(all, '2220'), undefined);
});

test('a document in another currency is named with it, and fits by its number only', () => {
  const abroad = { ...open('u', 'US-9', '10000'), kind: 'bill' as const, outstanding: { amount: '10000', currency: 'USD' } };
  const both = { ...choices, foreignDocuments: [abroad] };
  assert.deepEqual(fitting(both, { amount: -10000n, text: 'Transfer' }), []);
  assert.deepEqual(fitting(both, { amount: -16500n, text: 'Card US-9' }), [abroad]);
  const all = options(both, [], { amount: -16500n, decimals: 2 });
  assert.equal(found(all, 'US-9')?.label, 'Bill US-9 Kowhai Cafe, 100.00 USD open');
  assert.deepEqual(found(all, 'US-9')?.pays, { document: 'u', currency: 'USD' });
});

test('money to give back is named so, not open', () => {
  const bill = { ...open('d', 'B-4', '900'), kind: 'bill' as const };
  const both = { ...choices, documents: [choices.documents[2]!, bill] };
  const labels = (amount: bigint) => options(both, [], { amount, decimals: 2 }).slice(0, 2).map(({ label }) => label);
  assert.deepEqual(labels(-2500n), ['Invoice INV-7 Kowhai Cafe, 25.00 to refund', 'Bill B-4 Kowhai Cafe, 9.00 open']);
  assert.deepEqual(labels(900n), ['Invoice INV-7 Kowhai Cafe, 25.00 open', 'Bill B-4 Kowhai Cafe, 9.00 due back to you']);
});

test('the button on a line that one document fits names what it matches, not a payment', () => {
  assert.deepEqual([payWords('bill'), payWords('invoice')], ['Match this bill', 'Match this invoice']);
});

test('an invoice the billing system sent is named, with the clearing account to code its money to', () => {
  const invoice = (number: string, amount: string, currency = 'NZD') => ({ id: `i-${number}`, number, party: 'Buyer', total: { amount, currency }, account: '6100' });
  const sent = { ...choices, billed: [invoice('S-1', '4600'), invoice('S-2', '4600'), invoice('S-3', '100'), invoice('S-4', '4600', 'USD')] };
  const line = (amount: bigint, text = 'Transfer') => ({ amount, currency: 'NZD', text });
  const empty = [{ find: '', pays: undefined }];
  const byNumber = billedNote(sent, line(5n, 'Paid s-3'), empty);
  assert.equal(byNumber?.words, 'Invoice S-3 for Buyer was sent by your billing system. Money for it usually goes through the clearing account 6100 Rent: code this money there, not as a sale.');
  assert.equal(byNumber?.account?.code, '6100');
  const bySize = billedNote(sent, line(4600n), empty)!.words;
  assert.equal(bySize, 'This line is the same amount as invoice S-1 for Buyer (and 1 more), which your billing system sent. If this money is for it, code it to the clearing account 6100 Rent, not as a sale.');
  const before = { ...sent, billed: [{ ...invoice('S-3', '100'), usedBefore: true as const }] };
  assert.match(billedNote(before, line(5n, 'S-3'), empty)!.words, /\. Its payments go through the clearing account 6100 Rent: /);
  assert.equal(billedNote(sent, line(5n, 'S-3'), [{ find: 'INV-4', pays: { document: 'a' } }])?.account, undefined, 'a chosen document is not replaced');
  assert.match(billedNote(sent, line(5n), [{ find: 'S-4', pays: undefined }])!.words, /^Invoice S-4 for Buyer was sent/);
  assert.equal(billedNote(sent, line(100n), empty), undefined, 'an open document of that amount goes first');
  assert.equal(billedNote(sent, line(4600n), [{ find: '6100 Rent', pays: { account: '6100' } }]), undefined);
  const unknown = billedNote({ ...sent, billed: [{ ...invoice('S-9', '7'), account: undefined }] }, line(7n), empty);
  assert.deepEqual([unknown?.account, unknown?.words.includes("code it to your billing system's clearing account, not as a sale.")], [undefined, true]);
  const numbered = billedNote({ ...sent, billed: [{ ...invoice('S-9', '7'), account: undefined }] }, line(5n, 'S-9'), empty)!;
  assert.match(numbered.words, /\. It is paid through your billing system's clearing account: code this money there/);
});

test('money out naming a sent invoice is taken for its refund, to be recorded on the invoice first', () => {
  const invoice = (number: string, account?: string) => ({ id: `i-${number}`, number, party: 'Buyer', total: { amount: '4600', currency: 'NZD' }, account });
  const sent = { ...choices, billed: [invoice('S-3', '6100'), invoice('INV-7', '6100')] };
  const out = (text: string) => ({ amount: -4600n, currency: 'NZD', text });
  const empty = [{ find: '', pays: undefined }];
  const note = billedNote(sent, out('Refund s-3'), empty)!;
  assert.equal(note.words, 'This looks like a refund of invoice S-3 for Buyer, which your billing system sent. Record the refund on the invoice, after its credit note, from the clearing account 6100 Rent. Then code this money to that account, not to the invoice.');
  assert.deepEqual([note.account?.code, note.refunded], ['6100', { id: 'i-S-3', number: 'S-3' }]);
  assert.equal(billedNote(sent, out('Transfer'), empty), undefined, 'the amount alone says nothing');
  assert.equal(billedNote(sent, out('INV-7'), empty), undefined, 'a number that an open document here has is left to it');
  const chosen = billedNote(sent, out('s-3'), [{ find: '6100 Rent', pays: { account: '6100' } }])!;
  assert.deepEqual([chosen.account, chosen.refunded?.id], [undefined, 'i-S-3']);
  const unknown = billedNote({ ...sent, billed: [invoice('S-9')] }, out('S-9'), empty)!;
  assert.match(unknown.words, /from a gateway clearing account\. Then code this money to that same account/);
  assert.equal(billedNote(sent, { ...out('s-3'), amount: 4600n }, empty)!.refunded, undefined);
  const recorded = { ...sent, billed: [{ ...invoice('S-3', '9999'), refundedFrom: '6100' }] };
  const after = billedNote(recorded, out('s-3'), empty)!;
  assert.equal(after.words, 'A refund of this amount is recorded on invoice S-3 for Buyer. If this money is that refund, code it to the clearing account 6100 Rent, not to the invoice.');
  assert.equal(after.account?.code, '6100');
  assert.equal(billedNote(recorded, out('s-3'), [{ find: '6100 Rent', pays: { account: '6100' } }]), undefined);
});

test('an invoice number of digits alone is not read out of a date or an amount', () => {
  const sent = { ...choices, billed: [{ id: 'i28', number: '28', party: 'Buyer', total: { amount: '4600', currency: 'NZD' } }] };
  const note = (text: string) => billedNote(sent, { amount: -4600n, currency: 'NZD', text }, [{ find: '', pays: undefined }]);
  for (const text of ['Power 2026-12-28', 'Fee 28/12', 'Rate 1.28', 'Total 28,500']) assert.equal(note(text), undefined, text);
  for (const text of ['Refund 28', 'INV-28.', '28 refund']) assert.ok(note(text), text);
});

const bill = (id: string, number: string, party: string, amount: string) => ({ ...open(id, number, amount), kind: 'bill' as const, party });
const offeredOn = (text: string, ...documents: ReturnType<typeof bill>[]) => matching({ ...choices, documents }, { amount: -46000n, text }).map((each) => each.id);

test('two bills with one number are told apart by the amount and the name', () => {
  assert.deepEqual(offeredOn('Kauri 1001', bill('k', '1001', 'Kauri', '46000'), bill('r', '1001', 'Rimu', '12000')), ['k']);
  assert.deepEqual(offeredOn('Kauri 1001', bill('k', '1001', 'Kauri', '46000'), bill('r', '1001', 'Rimu', '46000')), ['k']);
  assert.deepEqual(offeredOn('Payment 1001', bill('k', '1001', 'Kauri', '46000'), bill('r', '1001', 'Rimu', '46000')), ['k', 'r']);
});

test('two bills of one amount are told apart by the name, and both are offered without one', () => {
  const both = [bill('k', '7', 'Kauri', '46000'), bill('r', '8', 'Rimu', '46000')];
  assert.deepEqual(offeredOn('rimu ltd', ...both), ['r']);
  assert.deepEqual(offeredOn('Transfer', ...both), ['k', 'r']);
  assert.deepEqual(offeredOn('Transfer', ...both, bill('t', '9', 'Totara', '46000')), []);
});

test('a name that is part of another name does not count where the longer one is in the line', () => {
  const both = [bill('s', '7', 'Kauri', '46000'), bill('l', '8', 'Kauri Timber', '46000')];
  assert.deepEqual(offeredOn('KAURI TIMBER 4411', ...both), ['l']);
  assert.deepEqual(offeredOn('KAURI 4411', ...both), ['s']);
  const unpaid = [bill('s', '7', 'Kauri', '46000'), bill('r', '9', 'Rimu', '46000'), bill('l', '8', 'Kauri Timber', '100')];
  assert.deepEqual(offeredOn('KAURI TIMBER 4411', ...unpaid), ['s', 'r']);
});

test('beside a document of another amount a second button is not offered without a number or a name', () => {
  assert.deepEqual(offeredOn('Ref 1001', bill('a', '1001', 'Kauri', '12000'), bill('b', '2', 'Rimu', '46000')), []);
  assert.deepEqual(offeredOn('Ref 1001', bill('a', '1001', 'Kauri', '12000')), ['a']);
  assert.deepEqual(offeredOn('KAURI 1001', bill('a', '1001', 'Kauri', '12000'), bill('b', '55', 'Kauri', '46000')), []);
  const three = ['a', 'b', 'c'].map((id) => bill(id, '1001', id, '46000'));
  assert.deepEqual(offeredOn('1001', ...three), []);
});

test('a document in another currency is offered only when nothing else fits, having no amount to compare', () => {
  const abroad = { ...bill('u', 'US-9', 'Kauri', '100'), outstanding: { amount: '100', currency: 'USD' } };
  const both = { ...choices, documents: [bill('r', '2', 'Rimu', '46000')], foreignDocuments: [abroad] };
  const offered = (text: string, amount = -46000n) => matching(both, { amount, text }).map(({ id }) => id);
  assert.deepEqual(offered('Kauri US-9'), []);
  assert.deepEqual(offered('Kauri US-9', -5n), ['u']);
  assert.deepEqual(offered('Transfer'), ['r']);
});

test('a button for one of two names the document', () => {
  assert.equal(matchWords('Bill 1001 Kauri'), 'Match bill 1001 Kauri');
});
