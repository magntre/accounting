import type { PoolClient } from 'pg';
import type { BillApproved, BillDraft } from '../../../../libs/api/src/routes.ts';
import { accountsOf } from '../bank/coding.ts';
import type { SupplyInfo } from '../bank/parts.ts';
import { lockPostings, openingDate } from '../books/opening-balances.ts';
import type { Send } from '../books/submit-opening.ts';
import { isTenant as isUuid, type Database } from '../database/database.ts';
import { toHome } from '../fx/rate.ts';
import { rateOn } from '../fx/rates.ts';
import { lockFiles } from '../files/store.ts';
import { contactFromName, contactNamed, sameName, tidyName } from '../invoices/contacts.ts';
import { post } from '../invoices/record.ts';
import { foreignCurrencies } from '../money.ts';
import { refused, refusedAll, type Refused } from '../refusal.ts';
import { registration, settingsOn } from '../tax/settings.ts';
import { record } from '../users/events.ts';
import { bookBill, type Bill, type ForeignBill } from './approval.ts';
import { draftColumns, fieldsOf, type Context } from './drafts.ts';
import { likelyTwice } from './likely.ts';
import { insertDocument } from './open-items.ts';

export type Approval = BillApproved | Refused | { stale: 'unknown' | 'changed' };

type Held = BillDraft & { approved: boolean; contactId: string | null };

type Converting = { currency: string | null; date: string | null; home: string; clearing: string | undefined; maxAgeDays: number };

async function foreignOn(client: PoolClient, tenant: string, { currency, date, home, clearing, maxAgeDays }: Converting) {
  if (!date || !currency || currency === home || !foreignCurrencies.includes(currency)) return undefined;
  const rate = await rateOn(client, tenant, currency, date, maxAgeDays);
  if ('refused' in rate) return undefined;
  if (!clearing) return refused({ code: 'no_role', message: 'no account has the role fx_clearing: run accounts role first' });
  const foreign: ForeignBill = { currency, rate, clearing, toHome: (minor) => toHome({ minor, currency }, rate, home)?.minor };
  return foreign;
}

async function judged(client: PoolClient, tenant: string, draft: BillDraft, supplyInfo: SupplyInfo | undefined, maxAgeDays: number) {
  const found = await registration(client, tenant);
  if ('refused' in found) return found;
  const books = await client.query<{ currency: string }>('SELECT home_currency AS currency FROM books WHERE tenant_id = $1', [tenant]);
  const accounts = await accountsOf(client, tenant);
  const payable = accounts.find(({ role }) => role === 'payable')?.id;
  const taxPending = accounts.find(({ role }) => role === 'tax_pending')?.id;
  if (!payable || !taxPending) return refused({ code: 'no_chart', message: 'the chart of accounts has no payable account yet' });
  const fields = fieldsOf(draft);
  const home = books.rows[0]!.currency;
  const clearing = accounts.find(({ role }) => role === 'fx_clearing')?.id;
  const foreign = await foreignOn(client, tenant, { currency: fields.currency, date: fields.date, home, clearing, maxAgeDays });
  if (foreign && 'refused' in foreign) return foreign;
  const bill = bookBill(draft.id, fields, supplyInfo, {
    currency: home,
    foreign,
    openingDate: await openingDate(client, tenant),
    accounts,
    country: found.country,
    settingsAt: (day) => {
      if (!found.history.some(({ startsOn }) => startsOn <= day)) return undefined;
      const current = settingsOn(found, day);
      return 'refused' in current ? current : current.settings;
    },
    control: { payable, taxPending },
  });
  return 'refused' in bill ? bill : { bill, registration: found.id };
}

async function taken(client: PoolClient, tenant: string, id: string, { party, number }: Bill, contact: string | null): Promise<boolean> {
  const { rowCount } = await client.query(
    `SELECT FROM documents WHERE tenant_id = $1 AND (id = $2 OR (kind = 'bill' AND removed_at IS NULL
       AND (contact_id = $5 OR ${sameName('party')} = ${sameName('$3::text')})
       AND lower(regexp_replace(number, '\\s', '', 'g')) = lower(regexp_replace($4, '\\s', '', 'g'))))`,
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

export async function approveDraft(
  database: Database,
  send: Send | null,
  tenant: string,
  asked: { id: string; revision: number; supplyInfo?: SupplyInfo; anyway?: string },
  { by, now, maxAgeDays }: Context & { maxAgeDays: number },
): Promise<Approval> {
  if (!isUuid(asked.id)) return { stale: 'unknown' };
  const approval = await database.withTenant(tenant, async (client): Promise<Approval> => {
    await client.query("SET LOCAL lock_timeout = '8s'");
    await lockPostings(client, tenant);
    await lockFiles(client, tenant);
    const { rows } = await client.query<Held>(
      `SELECT ${draftColumns}, approved_at IS NOT NULL AS approved, contact_id AS "contactId" FROM bill_drafts
       WHERE tenant_id = $1 AND id = $2 AND discarded_at IS NULL FOR UPDATE`,
      [tenant, asked.id],
    );
    if (!rows.length) return { stale: 'unknown' };
    const { approved, contactId, ...draft } = rows[0]!;
    if (draft.revision !== asked.revision) return { stale: 'changed' };
    const { id } = draft;
    if (approved) return { id };
    const result = await judged(client, tenant, draft, asked.supplyInfo, maxAgeDays);
    if ('refused' in result) return result;
    const { bill, registration: registered } = result;
    const known = contactId ?? (await contactNamed(client, tenant, tidyName(bill.party)))?.id ?? null;
    if (await taken(client, tenant, id, bill, known)) {
      return refused({ code: 'bill_exists', column: 'number', message: 'there is a bill of this supplier with this number, or the id is taken' });
    }
    const likely = await likelyTwice(client, tenant, bill, known);
    if (likely.length && !asked.anyway) return refusedAll(likely);
    const contact = known ?? (await contactFromName(client, tenant, bill.party, now));
    await insertDocument(client, tenant, id, { ...bill, kind: 'bill', contact }, { currency: bill.currency, registration: registered });
    if (!(await post(client, tenant, 'bill', bill.entry, bill.currency))) throw new Error('the key of the bill entry is taken');
    await moveFiles(client, tenant, id, now);
    const note = likely.length ? asked.anyway : null;
    await client.query('UPDATE bill_drafts SET approved_at = $3, duplicate_note = $4 WHERE tenant_id = $1 AND id = $2', [tenant, id, now, note]);
    await record(client, { tenant, at: now, by, action: 'bill_approved', subject: id, reason: note ? 'despite_duplicate' : undefined });
    return { id };
  });
  if ('id' in approval) await send?.(tenant);
  return approval;
}
