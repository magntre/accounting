import type { NewYearEndLine, YearEndLine } from '../../../../libs/api/src/routes.ts';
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
    const { rows } = await client.query<{ id: string; box: string; label: string; amount: string; currency: string }>(
      `SELECT l.id, l.box, l.label, l.amount::text, l.currency FROM year_end_lines l
       WHERE l.tenant_id = $1 AND l.year_to = $2 AND ${stillThere} ORDER BY l.added_at, l.id`,
      [tenant, to],
    );
    return rows.map(({ id, box, label, amount, currency }) => ({ id, box, label, amount: { amount, currency } }));
  });
}

export function problemWithLine(form: YearEndForm, { box, label, amount }: Pick<NewYearEndLine, 'box' | 'label' | 'amount'>) {
  const kind = form.boxes.find((each) => each.box === box)?.typed;
  if (!kind) return { code: 'box_not_typed', message: 'this box is not one that is typed' };
  if (!label.trim() || [...label.trim()].length > 100 || /\p{Cc}/u.test(label.trim())) return { code: 'label', message: 'say what it is, in at most 100 characters' };
  if (!written.test(amount)) return { code: 'amount', message: 'the amount is a whole number of the smallest unit, of at most 15 digits' };
  if (kind === 'positive' && amount.startsWith('-')) return { code: 'negative', message: `box ${box} takes no negative amount` };
  return undefined;
}

export async function addTypedLine(
  database: Database,
  tenant: string,
  line: NewYearEndLine,
  { by, now }: { by: Actor; now: Date },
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
  const added = { id: line.id, box: line.box, label: line.label.trim() };
  return database.withTenant(tenant, async (client) => {
    const books = await client.query<{ currency: string }>('SELECT home_currency AS currency FROM books WHERE tenant_id = $1', [tenant]);
    const { currency } = books.rows[0]!;
    const kept = { ...added, amount: { amount: String(BigInt(line.amount)), currency } };
    await client.query("SET LOCAL lock_timeout = '8s'");
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`year_end_lines ${tenant}`]);
    const sent = await client.query<{ same: boolean }>(
      `SELECT (year_to, box, label, amount) = ($3::date, $4::text, $5::text, $6::bigint) AND ${stillThere} AS same
       FROM year_end_lines l WHERE l.tenant_id = $1 AND l.id = $2`,
      [tenant, added.id, line.to, added.box, added.label, line.amount],
    );
    if (sent.rows.length) return sent.rows[0]!.same ? kept : refused({ code: 'id_used', message: 'this id belongs to another line or to a removed one' });
    const count = await client.query<{ count: number }>('SELECT count(*)::int AS count FROM year_end_lines WHERE tenant_id = $1 AND year_to = $2', [tenant, line.to]);
    if (count.rows[0]!.count >= mostLines) return refused({ code: 'too_many_lines', message: `a year takes at most ${mostLines} typed lines, removed ones counted` });
    await client.query(
      `INSERT INTO year_end_lines (tenant_id, id, year_to, box, label, amount, currency, added_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [tenant, added.id, line.to, added.box, added.label, line.amount, currency, now],
    );
    await record(client, { tenant, at: now, by, action: 'year_end_line_added', subject: added.id });
    return kept;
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
