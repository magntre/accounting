import type { PoolClient } from 'pg';
import type { NewYearEndLine, YearEnd, YearEndLine } from '../../../../libs/api/src/routes.ts';
import type { Database } from '../database/database.ts';
import { refused, type Refused } from '../refusal.ts';
import { record, type Actor } from '../users/events.ts';
import { held } from './profit-and-loss.ts';
import { yearEnd } from './years.ts';
import type { YearEndForm } from '../countries/report.ts';

const written = /^-?\d{1,15}$/;
const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export const mostLines = 500;

const stillThere = `NOT EXISTS (SELECT FROM year_end_removals r WHERE r.tenant_id = l.tenant_id AND r.line_id = l.id)`;

export async function typedLines(database: Database, tenant: string, to: string): Promise<YearEndLine[]> {
  return database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<{ id: string; box: string; label: string; amount: string; currency: string; code: string | null; name: string | null }>(
      `SELECT l.id, l.box, l.label, l.amount::text, l.currency, a.code, a.name FROM year_end_lines l
       LEFT JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
       WHERE l.tenant_id = $1 AND l.year_to = $2 AND ${stillThere} ORDER BY l.added_at, l.id`,
      [tenant, to],
    );
    return rows.map(({ id, box, label, amount, currency, code, name }) => ({ id, box, label, amount: { amount, currency }, ...(code && { account: { code, name: name! } }) }));
  });
}

export function problemWithLine(form: YearEndForm, { box, label, amount, account }: Pick<NewYearEndLine, 'box' | 'label' | 'amount' | 'account'>) {
  const kind = form.boxes.find((each) => each.box === box)?.typed;
  if (!kind) return { code: 'box_not_typed', message: 'this box is not one that is typed' };
  if (!label.trim() || [...label.trim()].length > 100 || /\p{Cc}/u.test(label.trim())) return { code: 'label', message: 'say what it is, in at most 100 characters' };
  if (!written.test(amount)) return { code: 'amount', message: 'the amount is a whole number of the smallest unit, of at most 15 digits' };
  if (kind === 'positive' && amount.startsWith('-')) return { code: 'negative', message: `box ${box} takes no negative amount` };
  if ((box === form.exceptional.box) !== !!account) return { code: 'account', message: `a line names an account in box ${form.exceptional.box} and in no other` };
  return undefined;
}

async function sentBefore(client: PoolClient, tenant: string, line: NewYearEndLine, label: string): Promise<YearEndLine | Refused | undefined> {
  const { rows } = await client.query<{ same: boolean; amount: string; currency: string; code: string | null; name: string | null }>(
    `SELECT (l.year_to, l.box, l.label, l.amount) = ($3::date, $4::text, $5::text, $6::bigint) AND a.code IS NOT DISTINCT FROM $7 AND ${stillThere} AS same,
       l.amount::text, l.currency, a.code, a.name
     FROM year_end_lines l LEFT JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
     WHERE l.tenant_id = $1 AND l.id = $2`,
    [tenant, line.id, line.to, line.box, label, line.amount, line.account ?? null],
  );
  if (!rows.length) return undefined;
  const { same, amount, currency, code, name } = rows[0]!;
  if (!same) return refused({ code: 'id_used', message: 'this id belongs to another line or to a removed one' });
  return { id: line.id, box: line.box, label, amount: { amount, currency }, ...(code && { account: { code, name: name! } }) };
}

const over = { code: 'over', message: 'no more than the account holds in the boxes for this year can be taken out of it' };

function notTaken(form: YearEndForm, pack: YearEnd, { box, amount, account }: NewYearEndLine) {
  if (!pack.boxes.find((each) => each.box === box)?.typed) return { code: 'box_filled', message: `the books fill box ${box} for this year` };
  if (box !== form.exceptional.box) return undefined;
  const held = pack.exceptional.accounts.find(({ code }) => code === account);
  return held && BigInt(amount) <= BigInt(held.amount.amount) ? undefined : over;
}

async function takenSince(client: PoolClient, tenant: string, pack: YearEnd, { to, box, amount, account }: NewYearEndLine) {
  const { rows } = await client.query<{ since: string }>(
    `SELECT coalesce(sum(l.amount), 0)::text AS since FROM year_end_lines l JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
     WHERE l.tenant_id = $1 AND l.year_to = $2 AND l.box = $3 AND a.code = $4 AND l.id <> ALL($5::uuid[]) AND ${stillThere}`,
    [tenant, to, box, account, pack.typed.map(({ id }) => id)],
  );
  const held = pack.exceptional.accounts.find(({ code }) => code === account)!;
  return BigInt(amount) + BigInt(rows[0]!.since) > BigInt(held.amount.amount) ? over : undefined;
}

export async function addTypedLine(
  database: Database,
  tenant: string,
  line: NewYearEndLine,
  { by, now, pack }: { by: Actor; now: Date; pack: (to: string) => Promise<YearEnd | Refused> },
): Promise<YearEndLine | Refused> {
  const base = await held(database, tenant);
  if ('refused' in base) return base;
  const { history, form } = base;
  if (!uuid.test(line.id)) return refused({ code: 'id', message: 'the id of a new line is a UUID' });
  if (!history.length) return refused({ code: 'no_balance_date', message: 'there is no balance date to find the financial year by' });
  const end = yearEnd(line.to, history);
  if (end !== line.to) return refused({ code: 'not_year_end', message: `the financial year holding ${line.to} ends on ${end}`, value: end });
  const problem = problemWithLine(form, line);
  if (problem) return refused(problem);
  const label = line.label.trim();
  const before = await database.withTenant(tenant, (client) => sentBefore(client, tenant, line, label));
  if (before) return before;
  const weighed = [form.exceptional.box, form.additions.box, ...form.paid].includes(line.box) ? await pack(line.to) : undefined;
  if (weighed && 'refused' in weighed) return weighed;
  const unfit = weighed && notTaken(form, weighed, line);
  if (unfit) return refused(unfit);
  return database.withTenant(tenant, async (client) => {
    await client.query("SET LOCAL lock_timeout = '8s'");
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`year_end_lines ${tenant}`]);
    const meanwhile = await sentBefore(client, tenant, line, label);
    if (meanwhile) return meanwhile;
    const gone = weighed && line.account ? await takenSince(client, tenant, weighed, line) : undefined;
    if (gone) return refused(gone);
    const count = await client.query<{ count: number }>('SELECT count(*)::int AS count FROM year_end_lines WHERE tenant_id = $1 AND year_to = $2', [tenant, line.to]);
    if (count.rows[0]!.count >= mostLines) return refused({ code: 'too_many_lines', message: `a year takes at most ${mostLines} typed lines, removed ones counted` });
    const books = await client.query<{ currency: string }>('SELECT home_currency AS currency FROM books WHERE tenant_id = $1', [tenant]);
    const { currency } = books.rows[0]!;
    const account = line.account
      ? (await client.query<{ id: string; code: string; name: string }>('SELECT id, code, name FROM accounts WHERE tenant_id = $1 AND code = $2', [tenant, line.account])).rows[0]
      : undefined;
    await client.query(
      `INSERT INTO year_end_lines (tenant_id, id, year_to, box, label, amount, currency, added_at, account_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [tenant, line.id, line.to, line.box, label, line.amount, currency, now, account?.id ?? null],
    );
    await record(client, { tenant, at: now, by, action: 'year_end_line_added', subject: line.id });
    const kept = { id: line.id, box: line.box, label, amount: { amount: String(BigInt(line.amount)), currency } };
    return account ? { ...kept, account: { code: account.code, name: account.name } } : kept;
  });
}

export async function removeTypedLine(
  database: Database,
  tenant: string,
  id: string,
  { by, now }: { by: Actor; now: Date },
): Promise<{ changed: boolean } | Refused> {
  const missing = () => refused({ code: 'no_line', message: 'there is no such typed line' });
  if (!uuid.test(id)) return missing();
  return database.withTenant(tenant, async (client) => {
    const { rows } = await client.query('SELECT 1 FROM year_end_lines WHERE tenant_id = $1 AND id = $2', [tenant, id]);
    if (!rows.length) return missing();
    const removal = await client.query('INSERT INTO year_end_removals (tenant_id, line_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [tenant, id]);
    if (!removal.rowCount) return { changed: false };
    await record(client, { tenant, at: now, by, action: 'year_end_line_removed', subject: id });
    return { changed: true };
  });
}
