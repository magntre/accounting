import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import * as data from './data.ts';

const days = ['2026-12-26', '2027-01-01', '2027-03-31', '2028-02-29', '2027-08-15'];

test('GST inside an amount is three twenty-thirds, rounded to the nearest cent', () => {
  assert.deepEqual([11500n, -11500n, 4n, -4n, 100n].map(data.gstIn), [1500n, -1500n, 1n, -1n, 13n]);
});

test('the latest period has ended and the books open a year before it', () => {
  assert.deepEqual(data.calendar('2026-12-26'), {
    today: '2026-12-26',
    opening: '2025-11-30',
    registeredFrom: '2025-10-01',
    periods: ['2025-11-30', '2026-01-31', '2026-03-31', '2026-05-31', '2026-07-31', '2026-09-30', '2026-11-30'],
  });
  assert.equal(data.calendar('2027-01-01').periods.at(-1), '2026-11-30');
  assert.equal(data.calendar('2027-02-01').periods.at(-1), '2027-01-31');
});

test('the opening balances of a known day', () => {
  assert.equal(data.openingBalances('2025-11-30'), [
    'code,debit,credit',
    '100,18500.00,',
    '110,6000.00,',
    '620,4945.00,',
    '630,14000.00,',
    '635,,2800.00',
    '800,,2185.00',
    '820,,2140.00',
    '825,,360.00',
    '900,,35960.00',
    '',
  ].join('\n'));
});

test('every supplier with an open bill has a contact of its own', () => {
  const owed = data.openItems('2025-11-30').filter((item) => item.kind === 'bill').map((item) => item.party);
  assert.deepEqual(data.suppliers.map((supplier) => supplier.name), owed);
});

test('every bank line is in the past, on any day', () => {
  for (const day of days) {
    const dates = data.calendar(day);
    for (const line of data.bankLines(dates)) assert.ok(line.date > dates.opening && line.date < day, line.details);
  }
});

test('the parts of every bank line add up to the line', () => {
  for (const day of days) {
    for (const { parts, cents, details } of data.bankLines(data.calendar(day))) {
      assert.equal(parts.reduce((total, part) => total + part.cents, 0n), cents, details);
    }
  }
});

test('only online card payments that were taken in are paid out to the bank', () => {
  for (const day of days) {
    const dates = data.calendar(day);
    const byNumber = new Map(data.invoices(dates).map((invoice) => [invoice.number, invoice]));
    const payouts = data.bankLines(dates).filter((line) => line.details.startsWith('Online card payout'));
    assert.ok(payouts.length > 6, day);
    for (const line of payouts) {
      const invoice = byNumber.get(line.details.split(' ')[3]!)!;
      assert.equal(invoice.payment?.gateway, 'online-card', `${invoice.number} on ${day}`);
      assert.equal(invoice.credit, undefined, `${invoice.number} on ${day}`);
    }
  }
});
