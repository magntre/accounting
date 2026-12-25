import { createHash } from 'node:crypto';
import { isDate } from '../dates.ts';
import { payRoles, type PayRole } from './accounts.ts';

type LineRequest = { role: string | number; amount: string; due_date?: string | null };

export type PayRunRequest = {
  id: string;
  pay_date: string;
  currency: string;
  lines: LineRequest[];
  replaces?: string | null;
};

export type PayLine = { role: PayRole; amount: bigint; dueDate: string | null };
export type PayRun = { id: string; payDate: string; currency: string; replaces: string | null; lines: PayLine[] };
export type BadRun = { refusal: 'BAD_REQUEST'; field: string } | { refusal: 'UNBALANCED'; field: 'lines' };

export const debitRoles: PayRole[] = ['wages', 'employer_retirement'];
const undated: PayRole[] = [...debitRoles, 'other_deductions_payable'];

const identifier = /^[A-Za-z0-9._-]{1,64}$/;
const currencyCode = /^[A-Z]{3}$/;
const wholeAmount = /^[1-9][0-9]{0,14}$/;
const day = (date: string) => isDate(date) && date >= '1900-01-01';

const roleOf = (name: string | number) => payRoles.find((role) => `ROLE_${role.toUpperCase()}` === name);

function readLine(line: LineRequest, payDate: string): PayLine | { field: string } {
  const role = roleOf(line.role);
  if (!role) return { field: 'lines.role' };
  if (!wholeAmount.test(line.amount)) return { field: 'lines.amount' };
  const dueDate = line.due_date ?? null;
  const misdated =
    dueDate !== null && (undated.includes(role) || !day(dueDate) || (role === 'net_pay_payable' && dueDate !== payDate));
  return misdated ? { field: 'lines.due_date' } : { role, amount: BigInt(line.amount), dueDate };
}

function badField({ id, pay_date: payDate, currency, replaces, lines }: PayRunRequest): string | undefined {
  if (!identifier.test(id)) return 'id';
  if (!day(payDate)) return 'pay_date';
  if (!currencyCode.test(currency)) return 'currency';
  if (replaces !== undefined && replaces !== null && !identifier.test(replaces)) return 'replaces';
  if (lines.length === 0 && (replaces === undefined || replaces === null)) return 'lines';
  return lines.length > payRoles.length ? 'lines' : undefined;
}

export function readPayRun(request: PayRunRequest): PayRun | BadRun {
  const bad = (field: string): BadRun => ({ refusal: 'BAD_REQUEST', field });
  const field = badField(request);
  if (field) return bad(field);
  const lines: PayLine[] = [];
  for (const sent of request.lines) {
    const line = readLine(sent, request.pay_date);
    if ('field' in line) return bad(line.field);
    if (lines.some(({ role }) => role === line.role)) return bad('lines.role');
    lines.push(line);
  }
  const balance = lines.reduce((sum, { role, amount }) => sum + (debitRoles.includes(role) ? amount : -amount), 0n);
  if (balance !== 0n) return { refusal: 'UNBALANCED', field: 'lines' };
  lines.sort((a, b) => payRoles.indexOf(a.role) - payRoles.indexOf(b.role));
  return { id: request.id, payDate: request.pay_date, currency: request.currency, replaces: request.replaces ?? null, lines };
}

export function contentHash({ payDate, currency, replaces, lines }: PayRun): string {
  const content = [payDate, currency, replaces, lines.map(({ role, amount, dueDate }) => [role, String(amount), dueDate])];
  return createHash('sha256').update(JSON.stringify(content)).digest('hex');
}
