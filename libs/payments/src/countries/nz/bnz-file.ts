import { type Money, type WageFile, type WageFileField, type WageFileOrder, WageFileRefused } from '../../wage-file.ts';
import { accountDigits } from './account.ts';
import { fileText, requiredFileText } from './file-text.ts';

const payingBank = '02';
const header = '1';
const directCredits = '7';
const payment = '2';
const payrollCode = '52';
const control = '3';
const mostPayments = 99_998;
const largestCents = 999_999_999_999n;
const hashDigits = 11;

function line(fields: readonly string[]): string {
  return `${fields.join(',')}\r\n`;
}

function day(value: string, field: WageFileField): string {
  const parsed = /^20[0-9]{2}-[0-9]{2}-[0-9]{2}$/.test(value) ? new Date(`${value}T00:00:00Z`) : undefined;
  if (!parsed || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new WageFileRefused('invalid-date', field, `The ${field} is a date of this century, written as YYYY-MM-DD.`);
  }
  return value.slice(2).replaceAll('-', '');
}

function yearAfter(date: string): string {
  return `${Number(date.slice(0, 4)) + 1}${date.slice(4)}`;
}

function cents(amount: Money, row: number): bigint {
  if (amount.currency !== 'NZD') {
    throw new WageFileRefused('currency-not-supported', 'amount', 'Only New Zealand dollars can be paid.', row);
  }
  if (amount.minor <= 0n || amount.minor > largestCents) {
    throw new WageFileRefused('invalid-amount', 'amount', 'An amount is above zero and at most 9,999,999,999.99.', row);
  }
  return amount.minor;
}

export function writeWageFile(order: WageFileOrder): WageFile {
  const payerAccount = accountDigits(order.payer.account, 'paying account');
  if (!payerAccount.startsWith(payingBank)) {
    throw new WageFileRefused(
      'paying-bank-not-supported',
      'paying account',
      'A wage file can be written only for a paying account whose bank code is 02.',
    );
  }
  const createdOn = day(order.createdOn, 'creation date');
  const payOn = day(order.payOn, 'payment date');
  if (order.payOn < order.createdOn || order.payOn > yearAfter(order.createdOn)) {
    throw new WageFileRefused('invalid-date', 'payment date', 'The payment date is from the creation date to a year after it.');
  }
  if (order.payments.length === 0) {
    throw new WageFileRefused('no-payments', 'payments', 'There is nothing to pay.');
  }
  if (order.payments.length > mostPayments) {
    throw new WageFileRefused('too-many-payments', 'payments', 'One file takes at most 99,998 payments.');
  }

  const payerName = requiredFileText(order.payer.name, 'payer name', 20);
  const reference = fileText(order.statement.reference, 'reference', 12);
  const code = fileText(order.statement.code, 'code', 12);
  const particulars = fileText(order.statement.particulars, 'particulars', 12);

  let total = 0n;
  let hash = 0n;
  const lines = order.payments.map((each, index) => {
    const row = index + 1;
    const account = accountDigits(each.account, 'account', row);
    const name = requiredFileText(each.name, 'name', 20, row);
    const amount = cents(each.amount, row);
    total += amount;
    hash += BigInt(account.slice(2, 2 + hashDigits));
    return line([payment, account, payrollCode, String(amount), name, reference, code, '', particulars, payerName, '', '', '']);
  });
  if (total > largestCents) {
    throw new WageFileRefused('total-too-large', 'total', 'The total is at most 9,999,999,999.99.');
  }
  const hashTotal = String(hash).padStart(hashDigits, '0').slice(-hashDigits);

  return {
    content: [
      line([header, '', '', '', payerAccount, directCredits, payOn, createdOn, '']),
      ...lines,
      line([control, String(total), String(lines.length), hashTotal]),
    ].join(''),
    extension: 'txt',
    count: lines.length,
    total: { minor: total, currency: 'NZD' },
  };
}
