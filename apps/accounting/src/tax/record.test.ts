import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newZealand } from '../countries/nz/index.ts';
import { taxReturnCsv } from './record-csv.ts';
import { asRecord, asReturn, underTheirPeriods, type EntryRow, type RecordRow } from './record.ts';

const header: RecordRow = {
  id: 'r', start: '2024-10-01', end: '2025-03-31', state: 'filed', boxes: { '15': '-2250' },
  filedOn: '2025-04-20', reference: 'A1', note: null, version: 1, requestedOn: null, decidedOn: null, changeOnly: false,
};

const entry = (id: string, date: string, late: Partial<EntryRow> = {}): EntryRow => ({
  total: 0, id, posting: 'p', reverses: null, awaits: null, date, code: 'standard_purchase', supplyInfo: null, net: '10000',
  tax: '1500', gross: '11500', bankLineId: 'l', description: '=1+1', documentId: null, documentKind: null,
  number: null, party: null, documentDate: null, lateStart: null, lateEnd: null, reason: null, ...late,
});

const late = { lateStart: '2024-04-01', lateEnd: '2024-09-30', reason: 'dispute', reasonBy: 'Example Owner' };
const found = asReturn(header, [entry('a', '2024-05-01', late), entry('b', '2024-11-01')]);

test('a recorded return lists its entries, late ones under the period they belong to', () => {
  assert.deepEqual(found.period, { start: '2024-10-01', end: '2025-03-31' });
  assert.deepEqual(found.boxes, { '15': { amount: '-2250', currency: 'NZD' } });
  assert.deepEqual(found.lines.map(({ id, gross }) => [id, gross.amount]), [['b', '11500']]);
  assert.deepEqual(found.late.map(({ period, items }) => [period.end, items.map(({ id, reason }) => [id, reason])]),
    [['2024-09-30', [['a', 'dispute']]]]);
});

test('only a withdrawn return says how it was withdrawn', () => {
  assert.equal(asRecord({ ...header, state: 'withdrawn', was: 'never_sent' }).was, 'never_sent');
  assert.ok(!('was' in asRecord({ ...header, was: null })));
});

test('a recorded return lists its late periods oldest first', () => {
  const later = { ...late, lateStart: '2024-10-01', lateEnd: '2025-03-31' };
  const both = asReturn(header, [entry('c', '2024-11-01', later), entry('a', '2024-05-01', late)]);
  assert.deepEqual(both.late.map(({ period }) => period.end), ['2024-09-30', '2025-03-31']);
});

test('a claimed entry keeps its filed period, or takes one from the registration', () => {
  const registration = { country: newZealand, balances: [{ startsOn: '1900-01-01', balanceMonth: 3 as const }], history: [{
    startsOn: '2023-04-01', registered: true, basis: 'payments' as const, filingMonths: 6 as const, cycleEndMonth: 3 as const,
    balanceMonth: 3 as const, rounding: 'per_line' as const,
  }] };
  const periods = underTheirPeriods(registration, [
    { ...entry('filed', '2027-09-01', { ...late, lateStart: '2023-10-01', lateEnd: '2024-03-31' }), claimedFor: '2024-05-01' },
    { ...entry('unfiled', '2027-09-01'), claimedFor: '2024-05-01' },
    { ...entry('before', '2027-09-01'), claimedFor: '2022-05-01' },
  ]).map(({ lateStart, lateEnd }) => [lateStart, lateEnd]);
  assert.deepEqual(periods, [['2023-10-01', '2024-03-31'], ['2024-04-01', '2024-09-30'], ['2023-04-01', '2023-09-30']]);
  assert.throws(() => underTheirPeriods(undefined, [{ ...entry('lost', '2027-09-01'), claimedFor: '2024-05-01' }]), /lost/);
});

test('an amended version is exported with when it was asked and decided', () => {
  const amended = { ...header, version: 2, state: 'accepted' as const, requestedOn: '2025-05-01', decidedOn: '2025-06-01' };
  const values = taxReturnCsv(asReturn(amended, [])).split('\r\n').map((row) => row.split(',').slice(0, 3).join());
  for (const row of ['version,,2', 'state,,accepted', 'requested on,,2025-05-01', 'decided on,,2025-06-01']) {
    assert.ok(values.includes(row), row);
  }
});

test('a recorded return is exported with what it was made of', () => {
  assert.deepEqual(taxReturnCsv(found).split('\r\n').slice(0, -1), [
    'row,box,value,period start,period end,late reason,date,code,net,tax,gross,currency,document kind,number,party,'
      + 'description,entry id,document id,bank line id,late reason given by',
    'version,,1,2024-10-01,2025-03-31,,,,,,,,,,,,,,,',
    'state,,filed,2024-10-01,2025-03-31,,,,,,,,,,,,,,,',
    'change only,,no,2024-10-01,2025-03-31,,,,,,,,,,,,,,,',
    'filed on,,2025-04-20,2024-10-01,2025-03-31,,,,,,,,,,,,,,,',
    'requested on,,,2024-10-01,2025-03-31,,,,,,,,,,,,,,,',
    'decided on,,,2024-10-01,2025-03-31,,,,,,,,,,,,,,,',
    'reference,,A1,2024-10-01,2025-03-31,,,,,,,,,,,,,,,',
    'note,,,2024-10-01,2025-03-31,,,,,,,,,,,,,,,',
    'box,15,-22.50,2024-10-01,2025-03-31,,,,,,,NZD,,,,,,,,',
    "entry,,,2024-10-01,2025-03-31,,2024-11-01,standard_purchase,100.00,15.00,115.00,NZD,,,,'=1+1,b,,l,",
    "late entry,,,2024-04-01,2024-09-30,dispute,2024-05-01,standard_purchase,100.00,15.00,115.00,NZD,,,,'=1+1,a,,l,Example Owner",
  ]);
});
