import type { ConversionPlan, ConversionSaved, ConversionSides, Money } from '../../../../libs/api/src/routes.ts';
import { onFirstOpenDay, type Late } from '../books/first-open-day.ts';
import { movedPlan } from '../books/late.ts';
import { isTenant as isUuid, type Database } from '../database/database.ts';
import { toHome } from '../fx/rate.ts';
import { rateOn } from '../fx/rates.ts';
import { refused, type Refused } from '../refusal.ts';
import { codableLine, storedLine } from './coding.ts';
import { apartDays, conversionDigest, planConversion, saveConversion, type Pair } from './conversion.ts';
import { daysApart } from './duplicates.ts';
import { bankSides } from './transfers.ts';

const offeredLines = 10;
const searchedLines = 100;

const money = (amount: bigint | string, currency: string): Money => ({ amount: String(amount), currency });
const size = (amount: bigint) => (amount < 0n ? -amount : amount);
const unknown = refused({ code: 'no_line', message: 'there is no such line, or its upload is removed' });

type Ranked = { date: string; worth?: bigint };

export function likeliest<Side extends Ranked>(sides: Side[], line: Ranked): Side[] {
  const far = ({ date }: Ranked) => Number(daysApart(date, line.date) > apartDays);
  const off = ({ worth }: Ranked) => (worth === undefined || line.worth === undefined ? undefined : size(worth - line.worth));
  return [...sides].sort((a, b) => far(a) - far(b) || smaller(off(a), off(b)) || daysApart(a.date, line.date) - daysApart(b.date, line.date));
}

function smaller(a: bigint | undefined, b: bigint | undefined): number {
  if (a === b) return 0;
  if (a === undefined || b === undefined) return a === undefined ? 1 : -1;
  return a < b ? -1 : 1;
}

type Candidate = { line: string; date: string; amount: string; currency: string; text: string };

type Asked = { tenant: string; line: string; account: string; maxAgeDays: number };

export async function conversionSides(database: Database, { tenant, line, account, maxAgeDays }: Asked): Promise<ConversionSides | Refused> {
  if (!isUuid(line)) return unknown;
  return database.withTenant(tenant, async (client) => {
    const own = await codableLine(client, tenant, line);
    if ('refused' in own) return own;
    const other = (await bankSides(client, tenant)).find(({ code }) => code === account);
    if (!other) return refused({ code: 'unknown_account', message: 'no bank account has this code' });
    if (other.currency === own.currency) {
      return refused({ code: 'same_currency', message: 'the two accounts have one currency: code each line to the other account' });
    }
    const { rows } = await client.query<Candidate>(
      `SELECT n.id AS line, v.line_date::text AS date, v.amount::text AS amount, v.currency, v.description AS text
       FROM bank_lines n
       JOIN bank_accounts b ON b.tenant_id = n.tenant_id AND b.id = n.bank_account_id
       JOIN LATERAL (SELECT * FROM bank_line_versions w WHERE w.tenant_id = n.tenant_id AND w.line_id = n.id
         ORDER BY w.number DESC LIMIT 1) v ON true
       WHERE n.tenant_id = $1 AND n.bank_account_id = $2 AND n.excluded_reason IS NULL AND NOT n.held
         AND n.removed_at IS NULL AND n.gone_at IS NULL AND v.line_date >= b.first_date AND sign(v.amount) = $3
         AND NOT EXISTS (SELECT FROM bank_matches m WHERE m.tenant_id = n.tenant_id AND m.line_id = n.id AND m.released_at IS NULL)
       ORDER BY abs(v.line_date - $4::date), v.line_date, n.id LIMIT $5`,
      [tenant, other.id, BigInt(own.amount) < 0n ? 1 : -1, own.date, searchedLines],
    );
    const rates = new Map<string, Parameters<typeof toHome>[1]>();
    for (const currency of [own.currency, other.currency].filter((each) => each !== own.home)) {
      const rate = await rateOn(client, tenant, currency, own.date, maxAgeDays);
      if (!('refused' in rate)) rates.set(currency, rate);
    }
    const worth = (amount: string, currency: string) => {
      const minor = size(BigInt(amount));
      if (currency === own.home) return minor;
      const rate = rates.get(currency);
      return rate && toHome({ minor, currency }, rate, own.home)?.minor;
    };
    const found = rows.map((row) => ({ ...row, worth: worth(row.amount, row.currency) }));
    const sides = likeliest(found, { date: own.date, worth: worth(own.amount, own.currency) }).slice(0, offeredLines);
    return {
      more: rows.length > offeredLines,
      sides: sides.map(({ line: id, date, amount, currency, text }) => {
        const apart = daysApart(date, own.date);
        return { line: id, date, amount: money(amount, currency), text, ...(apart > apartDays && { apart }) };
      }),
    };
  });
}

type Sides = { tenant: string; line: string; other: string; maxAgeDays: number; late?: Late; digest?: typeof conversionDigest };

async function pairOf(database: Database, { tenant, line, other }: Sides): Promise<Pair | undefined> {
  if (!isUuid(line)) return undefined;
  const own = await database.withTenant(tenant, (client) => storedLine(client, tenant, line));
  if (!own) return undefined;
  return BigInt(own.amount) < 0n ? { out: line, in: other } : { out: other, in: line };
}

export async function shownConversion(database: Database, { late = {}, digest = conversionDigest, ...asked }: Sides): Promise<ConversionPlan | Refused> {
  const pair = await pairOf(database, asked);
  if (!pair) return unknown;
  const { tenant, maxAgeDays } = asked;
  const planned = await onFirstOpenDay(late, (on) => planConversion(database, tenant, pair, { maxAgeDays, apart: true, late: on }));
  if ('refused' in planned) return planned;
  const { date, booked, result, out, in: into, codes, names, rate, lines } = planned;
  const moved = booked === date ? undefined : await movedPlan(database, tenant, { date: booked, trueDate: date }, result, undefined);
  const apart = daysApart(out.date, into.date);
  return {
    plan: digest(pair, planned),
    date,
    home: out.home,
    sold: money(size(BigInt(out.amount)), out.currency),
    bought: money(into.amount, into.currency),
    rate,
    entry: lines.map(({ account, side, amount, currency }) => {
      return { code: codes.get(account)!, name: names.get(account)!, side, amount: money(amount, currency) };
    }),
    ...(apart > apartDays && { apart }),
    ...(moved && { moved }),
  };
}

type Submission = Sides & { user: string; seen: string };

export async function submitConversion(database: Database, { user, seen, ...asked }: Submission): Promise<ConversionSaved | Refused> {
  const pair = await pairOf(database, asked);
  if (!pair) return unknown;
  const { tenant, maxAgeDays, late } = asked;
  const saved = await saveConversion(database, tenant, pair, { by: { user }, now: new Date(), seen, maxAgeDays, apart: true, late });
  if ('refused' in saved) return saved;
  return { coding: { key: saved.key, state: 'pending' } };
}
