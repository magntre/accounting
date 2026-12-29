import type { PoolClient } from 'pg';
import type { BillApprovalRefusal, BillApproved, BillDraft, BillPlan } from '../../../../libs/api/src/routes.ts';
import { accountsOf } from '../bank/coding.ts';
import { bookingDay, dayToName, type Late } from '../books/first-open-day.ts';
import { documentMoved } from '../books/late.ts';
import type { SupplyInfo } from '../bank/parts.ts';
import { lockPostings, openingDate } from '../books/opening-balances.ts';
import type { Send } from '../books/submit-opening.ts';
import { isTenant as isUuid, type Database } from '../database/database.ts';
import { toHome } from '../fx/rate.ts';
import { rateOn } from '../fx/rates.ts';
import { lockFiles } from '../files/store.ts';
import { contactById, contactFromName, contactNamed, sameName, tidyName } from '../invoices/contacts.ts';
import { post } from '../invoices/record.ts';
import { foreignCurrencies } from '../money.ts';
import { refused, refusedAll, type Refusal, type Refused } from '../refusal.ts';
import { registration, settingsOn } from '../tax/settings.ts';
import { invoiceBasisAtTheStart } from './tax-day.ts';
import { missingRoles, noRole } from '../tax/missing-role.ts';
import { record } from '../users/events.ts';
import { bookBill, type Bill, type BillContext, type ForeignBill } from './approval.ts';
import { draftColumns, fieldsOf, type Context } from './drafts.ts';
import { likelyTwice } from './likely.ts';
import { dueAtIssue, insertDocument } from './open-items.ts';

type Accounts = Awaited<ReturnType<typeof accountsOf>>;

type Stale = { stale: 'unknown' | 'changed' };

export type Approval = BillApproved | Refused | Stale;

type Asked = { id: string; revision: number; supplyInfo?: SupplyInfo };

type Held = BillDraft & { approved: boolean; contactId: string | null };

type Sound = { bill: Bill; registration: string | undefined; accounts: Accounts; known: string | null; likely: Refusal[] };

type Converting = { currency: string | null; date: string | null; home: string; accounts: Accounts; maxAgeDays: number };

export async function foreignOn(client: PoolClient, tenant: string, { currency, date, home, accounts, maxAgeDays }: Converting) {
  if (!date || !currency || currency === home || !foreignCurrencies.includes(currency)) return undefined;
  const rate = await rateOn(client, tenant, currency, date, maxAgeDays);
  if ('refused' in rate) return undefined;
  const holding = (role: string) => accounts.find((account) => account.role === role)?.id;
  const clearing = holding('fx_clearing');
  if (!clearing) return refused<BillApprovalRefusal>(noRole(...missingRoles(holding, 'fx_clearing', 'fx_result')));
  const foreign: ForeignBill = { currency, rate, clearing, toHome: (minor) => toHome({ minor, currency }, rate, home)?.minor };
  return foreign;
}

export async function billBooks(client: PoolClient, tenant: string) {
  const found = await registration(client, tenant);
  if ('refused' in found) return found;
  const books = await client.query<{ currency: string }>('SELECT home_currency AS currency FROM books WHERE tenant_id = $1', [tenant]);
  const accounts = await accountsOf(client, tenant);
  const payable = accounts.find(({ role }) => role === 'payable')?.id;
  const taxPending = accounts.find(({ role }) => role === 'tax_pending')?.id;
  const needsUnpaid = !(await invoiceBasisAtTheStart(client, tenant));
  if (!payable || (needsUnpaid && !taxPending)) {
    const missing = missingRoles((role) => accounts.some((account) => account.role === role), 'payable', ...(needsUnpaid ? ['tax_pending' as const] : []));
    return refused<BillApprovalRefusal>({ ...noRole(...missing), code: 'no_chart' });
  }
  const context: Omit<BillContext, 'foreign'> = {
    currency: books.rows[0]!.currency,
    openingDate: await openingDate(client, tenant),
    accounts,
    country: found.country,
    settingsAt: (day) => {
      if (!found.history.some(({ startsOn }) => startsOn <= day)) return undefined;
      const current = settingsOn(found, day);
      return 'refused' in current ? current : current.settings;
    },
    control: { payable, taxPending, tax: accounts.find(({ role }) => role === 'tax')?.id },
  };
  return { context, registration: found.id, accounts };
}

async function judged(client: PoolClient, tenant: string, draft: BillDraft, supplyInfo: SupplyInfo | undefined, maxAgeDays: number) {
  const books = await billBooks(client, tenant);
  if ('refused' in books) return books;
  const { context, registration, accounts } = books;
  const fields = fieldsOf(draft);
  const home = context.currency;
  const foreign = await foreignOn(client, tenant, { currency: fields.currency, date: fields.date, home, accounts, maxAgeDays });
  if (foreign && 'refused' in foreign) return foreign;
  const bill = bookBill(draft.id, fields, supplyInfo, { ...context, foreign });
  return 'refused' in bill ? bill : { bill, registration, accounts };
}

export const sameSupplierNumber = `$4 <> '' AND kind = 'bill' AND removed_at IS NULL
  AND (contact_id = $5 OR ${sameName('party')} = ${sameName('$3::text')})
  AND lower(regexp_replace(number, '\\s', '', 'g')) = lower(regexp_replace($4, '\\s', '', 'g'))`;

export async function taken(client: PoolClient, tenant: string, id: string, { party, number }: Bill, contact: string | null): Promise<boolean> {
  const { rowCount } = await client.query(
    `SELECT FROM documents WHERE tenant_id = $1 AND (id = $2 OR (${sameSupplierNumber}))`,
    [tenant, id, party, number, contact],
  );
  return Boolean(rowCount);
}

const moveFiles = (client: PoolClient, tenant: string, id: string, now: Date) =>
  client.query(
    `WITH moved AS (
       UPDATE file_links SET removed_at = $3 WHERE tenant_id = $1 AND draft_id = $2 AND removed_at IS NULL
       RETURNING file_id, linked_at)
     INSERT INTO file_links (tenant_id, id, file_id, document_id, linked_at)
     SELECT $1, gen_random_uuid(), file_id, $2, linked_at FROM moved`,
    [tenant, id, now],
  );

async function held(client: PoolClient, tenant: string, { id, revision }: Asked, locked: '' | 'FOR UPDATE'): Promise<Held | Stale> {
  const { rows } = await client.query<Held>(
    `SELECT ${draftColumns}, approved_at IS NOT NULL AS approved, contact_id AS "contactId" FROM bill_drafts
     WHERE tenant_id = $1 AND id = $2 AND discarded_at IS NULL ${locked}`,
    [tenant, id],
  );
  if (!rows.length) return { stale: 'unknown' };
  return rows[0]!.revision === revision ? rows[0]! : { stale: 'changed' };
}

async function considered(client: PoolClient, tenant: string, { contactId, approved, ...draft }: Held, { supplyInfo }: Asked, maxAgeDays: number): Promise<Sound | Refused> {
  const result = await judged(client, tenant, draft, supplyInfo, maxAgeDays);
  if ('refused' in result) return result;
  const { bill, registration, accounts } = result;
  const known = contactId ?? (await contactNamed(client, tenant, tidyName(bill.party)))?.id ?? null;
  if (await taken(client, tenant, draft.id, bill, known)) {
    return refused<BillApprovalRefusal>({ code: 'bill_exists', column: 'number', message: 'there is a bill of this supplier with this number, or the id is taken' });
  }
  return { bill, registration, accounts, known, likely: await likelyTwice(client, tenant, bill, known) };
}

type Planned = { plan: BillPlan; result: boolean; taxDue: 'issued' | 'paid' };

async function planned(database: Database, tenant: string, asked: Asked, maxAgeDays: number): Promise<Planned | Refused | Stale> {
  return database.withTenant(tenant, async (client) => {
    await client.query('SET TRANSACTION READ ONLY');
    const draft = await held(client, tenant, asked, '');
    if ('stale' in draft) return draft;
    if (draft.approved) return { stale: 'changed' };
    const sound = await considered(client, tenant, draft, asked, maxAgeDays);
    if ('refused' in sound) return sound;
    const { bill, accounts, known, likely } = sound;
    const money = (amount: bigint, currency = bill.currency) => ({ amount: String(amount), currency });
    const named = new Map(accounts.map((account) => [account.id, account]));
    const contact = known ? await contactById(client, tenant, known) : undefined;
    const result = bill.entry.lines.some(({ account }) => ['income', 'expense'].includes(named.get(account)!.type));
    const plan: BillPlan = {
      date: bill.date,
      dueDate: bill.dueDate,
      total: money(bill.lines.reduce((sum, { gross }) => sum + gross, 0n)),
      rate: bill.rate ? { quoted: bill.rate.quoted, quote: bill.rate.quote, date: bill.rate.date, source: bill.rate.source } : null,
      contact: contact ?? { id: null, name: tidyName(bill.party) },
      entry: bill.entry.lines.map(({ account, side, amount, currency }) => {
        const { code, name } = named.get(account)!;
        return { code, name, side, amount: money(amount, currency) };
      }),
      tax: bill.lines.flatMap(({ code, net, tax, gross }, index) =>
        code === null ? [] : [{ row: index + 1, code, net: money(net), tax: money(tax), gross: money(gross) }],
      ),
      warnings: refusedAll(likely).refused.flatMap(({ code, value, message, on }) => (value === undefined ? [] : [{ code, value, message, ...(on && { on }) }])),
    };
    return { plan, result, taxDue: bill.taxDue };
  });
}

export async function planApproval(
  database: Database,
  tenant: string,
  asked: Asked,
  { maxAgeDays, lockedThrough }: { maxAgeDays: number; lockedThrough?: string },
): Promise<BillPlan | Refused | Stale> {
  if (!isUuid(asked.id)) return { stale: 'unknown' };
  const found = await planned(database, tenant, asked, maxAgeDays);
  if (!('plan' in found)) return found;
  const { plan, result, taxDue } = found;
  const bookedOn = dayToName(plan.date, { lockedThrough });
  if (!bookedOn) return plan;
  return { ...plan, moved: await documentMoved(database, tenant, { date: bookedOn, trueDate: plan.date }, result, plan.tax, taxDue) };
}

export async function approveDraft(
  database: Database,
  send: Send | null,
  tenant: string,
  asked: Asked & Late & { anyway?: string },
  { by, now, maxAgeDays }: Context & { maxAgeDays: number },
): Promise<Approval> {
  if (!isUuid(asked.id)) return { stale: 'unknown' };
  const approval = await database.withTenant(tenant, async (client): Promise<Approval> => {
    await client.query("SET LOCAL lock_timeout = '8s'");
    await lockPostings(client, tenant);
    await lockFiles(client, tenant);
    const draft = await held(client, tenant, asked, 'FOR UPDATE');
    if ('stale' in draft) return draft;
    const { id } = draft;
    if (draft.approved) return { id };
    const sound = await considered(client, tenant, draft, asked, maxAgeDays);
    if ('refused' in sound) return sound;
    const { bill, registration: registered, known, likely } = sound;
    const booking = bookingDay(bill.date, asked);
    if ('refused' in booking) return booking;
    if (likely.length && !asked.anyway) return refusedAll(likely);
    const contact = known ?? (await contactFromName(client, tenant, bill.party, now));
    await insertDocument(client, tenant, id, { ...bill, kind: 'bill', contact }, { currency: bill.currency, registration: registered });
    const dated = { ...bill.entry, date: booking.date };
    const posting = await post(client, tenant, 'bill', dated, bill.currency, booking.trueDate);
    if (!posting) throw new Error('the key of the bill entry is taken');
    if (bill.taxDue === 'issued') await dueAtIssue(client, tenant, id, posting);
    await moveFiles(client, tenant, id, now);
    const note = likely.length ? asked.anyway : null;
    await client.query('UPDATE bill_drafts SET approved_at = $3, duplicate_note = $4 WHERE tenant_id = $1 AND id = $2', [tenant, id, now, note]);
    await record(client, { tenant, at: now, by, action: 'bill_approved', subject: id, reason: note ? 'despite_duplicate' : undefined });
    return { id };
  });
  if ('id' in approval) await send?.(tenant);
  return approval;
}
