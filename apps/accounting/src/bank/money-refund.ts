import type { PoolClient } from 'pg';
import { heldSource, needsRegistration, takenFrom, usedOf, type Found, type Used } from '../documents/held-source.ts';
import { isTenant as isUuid } from '../database/database.ts';
import { formatAmount } from '../money.ts';
import { refused, type Refusal, type Refused } from '../refusal.ts';
import { heldRole } from './money-held.ts';
import type { Account, CodedPart, Part } from './parts.ts';
import { signedAmount } from './statement.ts';

export type Refund = { from: string; part: number; amount: bigint; took: ReturnType<typeof takenFrom>; source: Found };

export const namesHeld = (part: Part) => part.document === undefined && (part.from !== undefined || part.fromPart !== undefined);

type Wrong = Refusal & { column: string };
type Line = { date: string; currency: string; contact: string | undefined };
type Judging = { source: Found; used: Used; line: Line; amount: bigint; registered: boolean };

const problem = (column: string, code: string, message: string): Wrong => ({ column, code, message });

const unknown = problem('from', 'unknown_held', 'there is no money held with this id and part');

export function readRefund(part: CodedPart, currency: string): { from: string; part: number; amount: bigint } | Wrong {
  const { fromPart = '' } = part;
  const from = (part.from ?? '').toLowerCase();
  const extra = (['held', 'tax', 'reason', 'supplyInfo'] as const).find((field) => part[field] !== undefined);
  if (extra) return problem(extra, 'bad_parts', `money given back goes as it came: leave ${extra} out`);
  if (!isUuid(from) || !/^[1-9][0-9]{0,2}$/.test(fromPart)) {
    return problem('from', 'bad_parts', 'say which money is given back: from is its id and fromPart its part, 1 to 999');
  }
  const signed = signedAmount(part.amount, currency);
  if (!signed || signed > 0n) return problem('amount', 'bad_amount', 'money given back leaves the bank: a minus amount');
  return { from, part: Number(fromPart), amount: -signed };
}

export function judgeRefund({ source, used, line, amount, registered }: Judging): Wrong | undefined {
  if (!source.stands) return problem('from', 'unknown_held', 'this money held was undone or refused by the books');
  if (source.state !== 'booked') return problem('from', 'not_booked', 'the money held is not in the books yet: try again shortly');
  if (!line.contact || line.contact !== source.contact) {
    return problem('from', 'other_customer', 'the money is held for another customer than the contact of this line');
  }
  if (source.currency !== line.currency) {
    return problem('from', 'not-built', `money held in ${source.currency} is given back only from a line in ${source.currency}`);
  }
  if (line.date < source.date) return problem('from', 'bad_date', `this money was received on ${source.date}, after the day of this line`);
  const left = source.amount - used.amount;
  if (amount > left) {
    const message = left ? `only ${formatAmount(left, source.currency)} of this money is left` : 'all of this money is used';
    return problem('amount', 'outstanding', message);
  }
  if (needsRegistration(source, registered)) {
    return problem('from', 'not-registered', 'not registered for tax on this date, so the GST of the deposit cannot be given back');
  }
}

type Asked = { line: Line; parts: Part[]; accounts: Account[]; registered: boolean };

export async function refundsIn(client: PoolClient, tenant: string, { line, parts, accounts, registered }: Asked) {
  const holding = accounts.find((account) => account.role === heldRole)?.code;
  const found = new Map<number, Refund>();
  const seen = new Set<string>();
  for (const [index, part] of parts.entries()) {
    if (part.document !== undefined || !namesHeld(part) || part.account !== holding) continue;
    const row = index + 1;
    const wrong = (problem: Wrong) => refused({ ...problem, row });
    const asked = readRefund(part, line.currency);
    if ('code' in asked) return wrong(asked);
    const { from, part: position, amount } = asked;
    if (seen.has(`${from}/${position}`)) return wrong(problem('from', 'twice', 'one part gives back from money held: add its amounts up'));
    seen.add(`${from}/${position}`);
    const source = await heldSource(client, tenant, from, position);
    if (!source) return wrong(unknown);
    const used = await usedOf(client, tenant, from, position);
    const unfit = judgeRefund({ source, used, line, amount, registered });
    if (unfit) return wrong(unfit);
    found.set(index, { from, part: position, amount, took: takenFrom(source, used, amount), source });
  }
  return found;
}
