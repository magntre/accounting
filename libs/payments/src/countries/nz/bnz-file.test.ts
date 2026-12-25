import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type WageFileField, type WageFileOrder, type WageFileRefusalCode, WageFileRefused } from '../../wage-file.ts';
import { fileText } from './file-text.ts';
import { writeWageFile } from './bnz-file.ts';

const nzd = (minor: bigint) => ({ minor, currency: 'NZD' });
const payee = { account: '99-9999-0000002-000', name: 'A Example', amount: nzd(61_234n) };
const anotherBank = '99-9999-0000001-000';
const order: WageFileOrder = {
  payer: { account: anotherBank.replace(/^99/, '02'), name: 'Example Ltd' },
  createdOn: '2027-03-31',
  payOn: '2027-04-01',
  statement: { particulars: 'Example Ltd', code: '010427', reference: 'WAGES' },
  payments: [payee],
};

function refused(changes: Partial<WageFileOrder>, code: WageFileRefusalCode, field: WageFileField, row?: number): void {
  assert.throws(
    () => writeWageFile({ ...order, ...changes }),
    (error) =>
      error instanceof WageFileRefused &&
      error.code === code &&
      error.field === field &&
      error.row === row &&
      !/[0-9]{7}|[0-9]{4}[ -][0-9]{7}/.test(error.message),
  );
}

function paying(changes: Partial<typeof payee>): Partial<WageFileOrder> {
  return { payments: [payee, { ...payee, ...changes }] };
}

test('a file has a header, a line for each payment and the control totals', () => {
  assert.deepEqual(writeWageFile(order), {
    content:
      '1,,,,0299990000001000,7,270401,270331,\r\n' +
      '2,9999990000002000,52,61234,A Example,WAGES,010427,,Example Ltd,Example Ltd,,,\r\n' +
      '3,61234,1,99990000002\r\n',
    extension: 'txt',
    count: 1,
    total: nzd(61_234n),
  });
});

test('the hash adds branch and account of every payee and keeps the last eleven digits', () => {
  const second = { account: '9999990000002000', name: 'B Example', amount: nzd(100_050n) };
  const file = writeWageFile({ ...order, payments: [payee, second] });
  assert.ok(file.content.endsWith('\r\n3,161284,2,99980000004\r\n'));
  assert.deepEqual(file.total, nzd(161_284n));
});

test('a hash of few digits is filled to eleven with zeros', () => {
  const file = writeWageFile({ ...order, payments: [{ ...payee, account: '99-0000-0000012-00' }] });
  assert.ok(file.content.includes('\r\n2,990000000001200,52,'));
  assert.ok(file.content.endsWith('\r\n3,61234,1,00000000012\r\n'));
});

test('optional statement fields may be empty', () => {
  const file = writeWageFile({ ...order, statement: { particulars: '', code: '', reference: '' } });
  assert.ok(file.content.includes(',A Example,,,,,Example Ltd,,,\r\n'));
});

test('a paying account at another bank is refused', () => {
  refused({ payer: { ...order.payer, account: anotherBank } }, 'paying-bank-not-supported', 'paying account');
});

test('an account of the wrong shape is refused without repeating it', () => {
  for (const account of ['', '99-9999-000001-000', '99-9999-0000001-0', '99-9999 0000001-000', '99-9999-0000001-000,']) {
    refused(paying({ account }), 'invalid-account', 'account', 2);
  }
  refused({ payer: { ...order.payer, account: '1234' } }, 'invalid-account', 'paying account');
  refused(paying({ account: '99-9999-12345678-00' }), 'invalid-account', 'account', 2);
});

test('macrons are written without the macron, composed or not', () => {
  assert.equal(fileText('Tāne Ōtū', 'name', 20), 'Tane Otu');
  assert.equal(fileText('Ta\u0304ne', 'name', 20), 'Tane');
  assert.equal(fileText("O'Example & Co. #1?:_/-", 'name', 30), "O'Example & Co. #1?:_/-");
});

test('text of exactly the longest length is taken', () => {
  const twelve = 'A'.repeat(12);
  const file = writeWageFile({
    ...order,
    statement: { particulars: twelve, code: twelve, reference: twelve },
    payments: [{ ...payee, name: 'B'.repeat(20) }],
  });
  assert.ok(file.content.includes(`,${'B'.repeat(20)},${twelve},${twelve},,${twelve},`));
});

test('text the file cannot carry is refused, never cut', () => {
  for (const name of ['', 'A, Example', 'Zoé', 'A’Example', ' A', 'A ', '-A', 'A\r\n2', '=1+1', 'A'.repeat(21)]) {
    refused(paying({ name }), 'invalid-text', 'name', 2);
  }
  refused(paying({ name: '\u0304' }), 'invalid-text', 'name', 2);
  for (const name of ['', 'A'.repeat(21)]) {
    refused({ payer: { ...order.payer, name } }, 'invalid-text', 'payer name');
  }
  for (const field of ['particulars', 'code', 'reference'] as const) {
    refused({ statement: { ...order.statement, [field]: 'A'.repeat(13) } }, 'invalid-text', field);
  }
});

test('an amount is above zero, fits twelve digits and is in New Zealand dollars', () => {
  refused(paying({ amount: nzd(0n) }), 'invalid-amount', 'amount', 2);
  refused(paying({ amount: nzd(-1n) }), 'invalid-amount', 'amount', 2);
  refused(paying({ amount: nzd(1_000_000_000_000n) }), 'invalid-amount', 'amount', 2);
  refused(paying({ amount: { minor: 1n, currency: 'AUD' } }), 'currency-not-supported', 'amount', 2);
  refused(paying({ amount: nzd(999_999_999_999n) }), 'total-too-large', 'total');
  assert.ok(writeWageFile({ ...order, payments: [{ ...payee, amount: nzd(999_999_999_999n) }] }).content);
});

test('the payment date is from the creation date to a year after it', () => {
  refused({ payOn: '2027-03-30' }, 'invalid-date', 'payment date');
  refused({ payOn: '2028-04-01' }, 'invalid-date', 'payment date');
  refused({ payOn: '2027-02-30' }, 'invalid-date', 'payment date');
  refused({ createdOn: '31/03/2027' }, 'invalid-date', 'creation date');
  refused({ createdOn: '1999-03-31' }, 'invalid-date', 'creation date');
  assert.ok(writeWageFile({ ...order, payOn: '2027-03-31' }).content);
  assert.ok(writeWageFile({ ...order, payOn: '2028-03-31' }).content);
  refused({ createdOn: '2028-02-29', payOn: '2029-03-01' }, 'invalid-date', 'payment date');
});

test('a file holds from one to 99,998 payments', () => {
  assert.equal(writeWageFile({ ...order, payments: Array.from({ length: 99_998 }, () => payee) }).count, 99_998);
  refused({ payments: [] }, 'no-payments', 'payments');
  refused({ payments: Array.from({ length: 99_999 }, () => payee) }, 'too-many-payments', 'payments');
});
