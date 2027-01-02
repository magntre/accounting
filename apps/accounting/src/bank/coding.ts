import { hash, randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { creditedLine, creditedOn, creditUndone } from '../documents/credited.ts';
import { bookingDay, type Late } from '../books/first-open-day.ts';
import { lockPostings } from '../books/opening-balances.ts';
import { coveredBy, drawnFrom, paidIn, putInto, released, share } from '../fx/carried.ts';
import { heldIn, type Of } from '../fx/movements.ts';
import { toHome, type Quote } from '../fx/rate.ts';
import { rateOn } from '../fx/rates.ts';
import { isTenant as isUuid, type Database } from '../database/database.ts';
import type { State } from '../outbox/store.ts';
import { refused, type Refused } from '../refusal.ts';
import { contactById, contactFromName, contactNamed } from '../invoices/contacts.ts';
import { missingRoles, noRole } from '../tax/missing-role.ts';
import { claimedTax, fromCredit } from '../tax/adjustment.ts';
import { registration, settingsOn } from '../tax/settings.ts';
import { record, type Actor } from '../users/events.ts';
import type { Due, OpenDocument } from './allocation.ts';
import { unsettledItems } from '../documents/opening-gst.ts';
import { notHeld, ownKey, unheldAmong, suppliedOn } from '../documents/unheld.ts';
import type { Annotation } from './annotation.ts';
import { lockBankAccount } from './lines.ts';
import { transferOf, type Transfer } from './transfers.ts';
import { signedAmount } from './statement.ts';
import { heldRole } from './money-held.ts';
import { namesHeld, refundsIn } from './money-refund.ts';
import { judgeCoding, payoutsIn, type Account, type Coding, type Drawn, type Part, type Payouts } from './parts.ts';
import { latestSupply, supplyInfoNow } from '../tax/supply.ts';
import { postingsByKey } from '../outbox/by-key.ts';
import { dueSinceIssue } from '../documents/tax-day.ts';

export type Match = { key: string; state: State };
export type Rated = { quoted: string; quote: Quote; date: string; source: string };
export type Planned = Coding & {
  date: string;
  booked: string;
  result: boolean;
  amount: bigint;
  currency: string;
  version: number;
  registration?: string;
  valued?: { rate?: Rated; carried: bigint; bank: string };
  codes: Map<string, string>;
  names: Map<string, string>;
  transfer?: Transfer;
  contact?: { id?: string; name: string };
  note?: string;
};
export type Saved = { id: string; key: string };
type Within = (client: PoolClient) => Promise<Refused | ((posting: string) => Promise<void>)>;
export type By = { by: Actor; now: Date; maxAgeDays: number; seen?: string; digest?: typeof planDigest; late?: Late; within?: Within };

export type Line = {
  account: string;
  bank: string;
  date: string;
  amount: string;
  currency: string;
  home: string;
  version: number;
  excluded: string | null; held: boolean;
  gone: boolean;
  early: boolean;
};

const unknown = refused({ code: 'no_line', message: 'there is no such line, or its upload is removed' });

export const bankKey = (line: string, number: number) => `acc:bank/${line}/${number}`;

export async function liveMatch(client: PoolClient, tenant: string, line: string): Promise<Match | undefined> {
  const { rows } = await client.query<Match>(
    `SELECT p.external_id AS key, p.state FROM bank_matches m
     JOIN postings p ON p.tenant_id = m.tenant_id AND p.id = m.posting_id
     WHERE m.tenant_id = $1 AND m.line_id = $2 AND m.released_at IS NULL`,
    [tenant, line],
  );
  return rows[0];
}

export async function storedLine(client: PoolClient, tenant: string, line: string): Promise<Line | undefined> {
  const { rows } = await client.query<Line>(
    `SELECT l.bank_account_id AS account, b.account_id AS bank, v.line_date::text AS date, v.amount::text AS amount,
       v.currency, v.number AS version, l.excluded_reason AS excluded, l.held, l.gone_at IS NOT NULL AS gone,
       v.line_date < b.first_date AS early, k.home_currency AS home
     FROM bank_lines l
     JOIN bank_accounts b ON b.tenant_id = l.tenant_id AND b.id = l.bank_account_id
     JOIN books k ON k.tenant_id = l.tenant_id
     JOIN bank_line_versions v ON v.tenant_id = l.tenant_id AND v.line_id = l.id
     WHERE l.tenant_id = $1 AND l.id = $2 AND l.removed_at IS NULL ORDER BY v.number DESC LIMIT 1`,
    [tenant, line],
  );
  return rows[0];
}

type DocumentRow = Omit<OpenDocument, 'paid' | 'released' | 'lines'> &
  Pick<OpenDocument['lines'][number], 'taxRow' | 'supplyInfo'> & {
    paid: string;
    gross: string;
    tax: string;
    dueGross: string;
    dueTax: string;
    released: string;
    homeGross: string | null;
    homeTax: string | null;
    dueHomeGross: string;
    dueHomeTax: string;
  };

export const payableFromBank = `d.removed_at IS NULL AND d.source_id IS NULL
  AND (SELECT bool_and(u.state IN ('refused', 'conflicted')) FROM ${postingsByKey('u', 'd.tenant_id', ownKey('d'))}) IS NOT TRUE
  AND NOT EXISTS (SELECT FROM credit_notes n
    JOIN postings r ON r.tenant_id = n.tenant_id AND r.reverses_posting_id = n.posting_id AND r.state = 'pending'
    WHERE n.tenant_id = d.tenant_id AND n.document_id = d.id)`;
export const paidFromBank = `(SELECT coalesce(sum(a.amount), 0) FROM allocations a
  JOIN bank_matches m ON m.tenant_id = a.tenant_id AND m.id = a.match_id AND m.released_at IS NULL
  WHERE a.tenant_id = d.tenant_id AND a.document_id = d.id)`;

export async function openDocuments(client: PoolClient, tenant: string, parts: Part[]): Promise<OpenDocument[]> {
  const named = parts.flatMap(({ document }) => (document === undefined ? [] : [document.toLowerCase()]));
  const ids = named.filter(isUuid);
  if (!ids.length) return [];
  const { rows } = await client.query<DocumentRow>(
    `SELECT d.id, d.kind, d.number, d.currency, ${suppliedOn('d')}::text AS supplied, t.id AS "taxRow", ${dueSinceIssue('d')} AS "dueSinceIssue",
       ${supplyInfoNow} AS "supplyInfo",
       (l.gross - ${creditedLine('gross', 'l')})::text AS gross, (l.tax - ${creditedLine('tax', 'l')})::text AS tax,
       coalesce(u.gross, 0)::text AS "dueGross",
       coalesce(u.tax, 0)::text AS "dueTax",
       (l.home_gross - ${creditedLine('home_gross', 'l')})::text AS "homeGross",
       (l.home_tax - ${creditedLine('home_tax', 'l')})::text AS "homeTax",
       coalesce(u.home_gross, 0)::text AS "dueHomeGross",
       coalesce(u.home_tax, 0)::text AS "dueHomeTax",
       ${paidFromBank}::text AS paid,
       (SELECT coalesce(sum(a.home_released), 0) FROM allocations a
        JOIN bank_matches m ON m.tenant_id = a.tenant_id AND m.id = a.match_id AND m.released_at IS NULL
        WHERE a.tenant_id = d.tenant_id AND a.document_id = d.id)::text AS released
     FROM documents d
     JOIN document_lines l ON l.tenant_id = d.tenant_id AND l.document_id = d.id
     LEFT JOIN tax_rows t ON t.tenant_id = l.tenant_id AND t.document_id = l.document_id AND t.position = l.position
     ${latestSupply('d', 'd.id')}
     LEFT JOIN LATERAL (
       SELECT sum(x.gross) FILTER (WHERE x.kind <> 'adjustment') AS gross, sum(${claimedTax('x', 'tax')}) AS tax,
         sum(x.home_gross) FILTER (WHERE x.kind <> 'adjustment') AS home_gross, sum(${claimedTax('x')}) AS home_tax
       FROM tax_dues x
       WHERE x.tenant_id = t.tenant_id AND x.tax_row_id = t.id
         AND CASE WHEN ${fromCredit('x')} THEN NOT EXISTS (SELECT FROM postings p
             WHERE p.tenant_id = x.tenant_id AND p.id = x.posting_id AND (p.state IN ('refused', 'conflicted') OR ${creditUndone('p')}))
           ELSE EXISTS (SELECT FROM bank_matches m
             WHERE m.tenant_id = x.tenant_id AND m.posting_id = x.posting_id AND m.released_at IS NULL) END) u ON true
     WHERE d.tenant_id = $1 AND d.id = ANY($2::uuid[]) AND ${payableFromBank}
     ORDER BY d.id, l.position`,
    [tenant, ids],
  );
  const found = new Map<string, OpenDocument>();
  for (const row of rows) {
    const { id, kind, number, currency, supplied, taxRow, supplyInfo, dueSinceIssue } = row;
    const paid = BigInt(row.paid);
    const document = found.get(id) ?? { id, kind, number, currency, supplied, paid, released: BigInt(row.released), dueSinceIssue, lines: [] };
    found.set(id, document);
    const amounts = { gross: BigInt(row.gross), tax: BigInt(row.tax), dueGross: BigInt(row.dueGross), dueTax: BigInt(row.dueTax) };
    const home =
      row.homeGross === null
        ? undefined
        : {
            gross: BigInt(row.homeGross),
            tax: BigInt(row.homeTax!),
            dueGross: BigInt(row.dueHomeGross),
            dueTax: BigInt(row.dueHomeTax),
          };
    document.lines.push({ taxRow, supplyInfo, ...amounts, home });
  }
  for (const id of await unsettledItems(client, tenant, [...found.keys()])) found.get(id)!.unsettledGst = true;
  return [...found.values()];
}

export async function invoicesOpen(client: PoolClient, tenant: string) {
  const { rows } = await client.query<{ open: boolean }>(
    `SELECT EXISTS (SELECT FROM documents d WHERE d.tenant_id = $1 AND d.kind = 'invoice' AND d.settled_on IS NULL
       AND ${payableFromBank}
       AND (SELECT sum(l.gross) FROM document_lines l WHERE l.tenant_id = d.tenant_id AND l.document_id = d.id)
         - ${creditedOn('d')} - ${paidFromBank} > 0) AS open`,
    [tenant],
  );
  return rows[0]!.open;
}

export async function accountsOf(client: PoolClient, tenant: string) {
  const { rows } = await client.query<Account & { name: string; type: string }>(
    `SELECT a.id, a.code, a.name, a.type, a.role,
       EXISTS (SELECT FROM bank_accounts b WHERE b.tenant_id = a.tenant_id AND b.account_id = a.id) AS bank,
       EXISTS (SELECT FROM bank_accounts b WHERE b.tenant_id = a.tenant_id AND b.account_id = a.id AND b.can_owe) AS "canOwe",
       a.stopped_at IS NOT NULL AS stopped
     FROM accounts a WHERE a.tenant_id = $1 ORDER BY a.code`,
    [tenant],
  );
  return rows;
}

export async function taxOn(client: PoolClient, tenant: string, date: string) {
  const found = await registration(client, tenant);
  if ('refused' in found) return found;
  const registered = found.history.some(({ startsOn }) => startsOn <= date);
  const current = registered ? settingsOn(found, date) : undefined;
  if (current && 'refused' in current) return current;
  return { country: found.country, registration: found.id, settings: current?.settings };
}

type Accounts = Awaited<ReturnType<typeof accountsOf>>;
type Valuing = { line: Line; accounts: Accounts; parts: Part[]; maxAgeDays: number; heldOn: string };
type Terms = { maxAgeDays: number; about: Annotation; late?: Late };

export async function settledBalances(client: PoolClient, tenant: string, of: Of, { onAnyDay = false } = {}) {
  const { balances, waiting, pending } = await heldIn(client, tenant, of);
  if (waiting || (onAnyDay && pending)) {
    const when = onAnyDay ? '' : ' by this date';
    const message = `the ledger has not taken money that came into the account${when}: send it with outbox deliver first`;
    return refused({ code: 'unsettled', message });
  }
  return balances;
}

function gatewayPart({ line, accounts, parts }: Omit<Valuing, 'maxAgeDays' | 'heldOn'>) {
  const incoming = BigInt(line.amount) > 0n;
  const gateways = new Map(accounts.filter(({ role }) => role === 'gateway_clearing').map(({ code, id }) => [code, id]));
  for (const part of parts) {
    const account = part.document === undefined ? gateways.get(part.account) : undefined;
    const amount = account && signedAmount(part.amount, line.currency);
    const sameWay = typeof amount === 'bigint' && amount > 0n === incoming;
    if (account && amount && sameWay && (incoming || parts.length === 1)) return { account, amount };
  }
  return undefined;
}

type Money = { account: string; currency: string; amount: bigint; heldOn: string };
type Spending = Money & { home: string; date: string; canOwe?: boolean; maxAgeDays: number };

export async function spent(client: PoolClient, tenant: string, { account, currency, amount, heldOn, canOwe, ...on }: Spending) {
  const of = { account, currency, date: heldOn };
  const balances = await settledBalances(client, tenant, of, { onAnyDay: canOwe });
  if ('refused' in balances) return balances;
  if (canOwe) {
    const covered = coveredBy(balances, amount);
    let excess: bigint | undefined = 0n;
    if (covered.short) {
      const rate = await rateOn(client, tenant, currency, on.date, on.maxAgeDays);
      if ('refused' in rate) return rate;
      excess = toHome({ minor: covered.short, currency }, rate, on.home)?.minor;
    }
    if (excess === undefined) return refused({ code: 'too_large', message: 'the home value of the amount is too large' });
    return drawnFrom(covered, amount, excess).value;
  }
  const given = released(balances, amount);
  if (given !== 'overdrawn') return given;
  const message = `the account does not hold this much ${currency} from ${heldOn} on: code the money that came in first, and see outbox list for money the ledger did not take. A credit card or an overdraft can be marked as one that owes money: bank owing`;
  return refused({ code: 'overdrawn', message });
}

export async function repaying(client: PoolClient, tenant: string, { account, currency, amount, heldOn }: Money) {
  const of = { account, currency, date: heldOn };
  const balances = await settledBalances(client, tenant, of, { onAnyDay: true });
  if ('refused' in balances) return balances;
  return (value: bigint) => paidIn(balances, amount, value).home;
}

async function givenUp(client: PoolClient, tenant: string, { line, accounts, maxAgeDays, heldOn }: Omit<Valuing, 'parts'>) {
  const { currency, home, date } = line;
  const canOwe = accounts.find(({ id }) => id === line.bank)?.canOwe;
  const amount = -BigInt(line.amount);
  return spent(client, tenant, { account: line.bank, currency, amount, heldOn, home, date, canOwe, maxAgeDays });
}

async function settleOf(client: PoolClient, tenant: string, { line, accounts, heldOn }: Pick<Valuing, 'line' | 'accounts' | 'heldOn'>) {
  const amount = BigInt(line.amount);
  if (amount <= 0n || !accounts.find(({ id }) => id === line.bank)?.canOwe) return undefined;
  return repaying(client, tenant, { account: line.bank, currency: line.currency, amount, heldOn });
}

async function movedValue(
  client: PoolClient,
  tenant: string,
  given: Omit<Valuing, 'parts'>,
  { to, moves }: { to: Transfer['to']; moves: NonNullable<Transfer['moves']> },
) {
  const { line, accounts } = given;
  const holding = (role: string) => accounts.find((account) => account.role === role)?.id;
  const clearing = holding('fx_clearing');
  if (!clearing) return refused(noRole(...missingRoles(holding, 'fx_clearing', 'fx_result')));
  const total = BigInt(line.amount);
  const { amount, value: left } = moves;
  let whole = left;
  if (whole === undefined) {
    const out = await givenUp(client, tenant, given);
    if (typeof out !== 'bigint') return out;
    whole = out;
  }
  const of = left === undefined ? -total : amount;
  const toHome = (minor: bigint) => (minor < 0n ? -share(whole, -minor, of) : share(whole, minor, of));
  const beside = toHome(total - amount);
  const value = left ?? -whole - beside;
  const drawn = { account: to.id, currency: line.currency, amount, value };
  const carried = value + beside;
  const settle = await settleOf(client, tenant, given);
  if (settle && 'refused' in settle) return settle;
  return { currency: line.home, toHome, carried: settle ? undefined : carried, settle, drawn, clearing, result: holding('fx_result'), rate: undefined };
}

async function foreignValue(client: PoolClient, tenant: string, { line, accounts, parts, maxAgeDays, heldOn }: Valuing) {
  const holding = (role: string) => accounts.find((account) => account.role === role)?.id;
  const clearing = holding('fx_clearing');
  if (!clearing) return refused(noRole(...missingRoles(holding, 'fx_clearing', 'fx_result')));
  const rate = await rateOn(client, tenant, line.currency, line.date, maxAgeDays);
  if ('refused' in rate) return rate;
  const { currency } = line;
  const amount = BigInt(line.amount);
  const converted = (minor: bigint) => toHome({ minor, currency }, rate, line.home)?.minor;
  const from = `this much ${currency} from ${heldOn} on`;
  let carried: bigint | undefined;
  let drawn: Drawn | undefined;
  if (amount < 0n) {
    const given = await givenUp(client, tenant, { line, accounts, maxAgeDays, heldOn });
    if (typeof given !== 'bigint') return given;
    carried = -given;
  }
  const gateway = gatewayPart({ line, accounts, parts });
  if (gateway) {
    const of = { account: gateway.account, currency, date: heldOn };
    const balances = await settledBalances(client, tenant, of, { onAnyDay: true });
    if ('refused' in balances) return balances;
    if (carried === undefined) {
      const covered = coveredBy(balances, gateway.amount);
      const excess = covered.short ? converted(covered.short) : 0n;
      if (excess === undefined) return refused({ code: 'too_large', message: 'the home value of the amount is too large' });
      drawn = { ...gateway, currency, ...drawnFrom(covered, gateway.amount, excess) };
    } else {
      const home = putInto(balances, -gateway.amount, -carried);
      if (home === 'unvalued') {
        const message = `what the account holds from ${heldOn} on has no value in ${line.home} yet: code the money that came in first`;
        return refused({ code: 'overdrawn', message });
      }
      drawn = { ...gateway, currency, value: -home };
    }
  }
  const settle = await settleOf(client, tenant, { line, accounts, heldOn });
  if (settle && 'refused' in settle) return settle;
  const foreign = { currency: line.home, toHome: converted, carried, settle, drawn, clearing };
  const { quoted, quote, date: rateDate, source } = rate;
  return { ...foreign, result: holding('fx_result'), rate: { quoted, quote, date: rateDate, source } };
}

async function payoutValues(client: PoolClient, tenant: string, { line, accounts, parts, heldOn }: Omit<Valuing, 'maxAgeDays'>) {
  const payouts = payoutsIn(parts);
  if (!payouts.length || line.currency !== line.home) return undefined;
  const holding = (role: string) => accounts.find((account) => account.role === role)?.id;
  const clearing = holding('fx_clearing');
  if (!clearing) return refused(noRole(...missingRoles(holding, 'fx_clearing', 'fx_result')));
  const released: Payouts['released'] = new Map();
  for (const { index, code, currency, taken } of payouts) {
    const account = accounts.find((each) => each.code === code && each.role === 'gateway_clearing')?.id;
    if (!account) {
      released.set(index, { value: 0n, short: 0n, now: { foreign: 0n, home: 0n } });
      continue;
    }
    const balances = await settledBalances(client, tenant, { account, currency, date: heldOn }, { onAnyDay: true });
    if ('refused' in balances) return balances;
    released.set(index, coveredBy(balances, taken));
  }
  return { clearing, result: holding('fx_result'), released };
}

async function contactOf(client: PoolClient, tenant: string, given: Annotation['contact']) {
  if (!given) return undefined;
  if ('name' in given) return (await contactNamed(client, tenant, given.name)) ?? { id: undefined, name: given.name };
  return (await contactById(client, tenant, given.id)) ?? refused({ code: 'no_contact', message: 'there is no such contact' });
}

export async function codableLine(client: PoolClient, tenant: string, id: string): Promise<Line | Refused> {
  const line = await storedLine(client, tenant, id);
  if (!line) return unknown;
  if (line.excluded !== null) return refused({ code: 'excluded', message: 'the line is excluded' });
  if (line.held) return refused({ code: 'held', message: 'the line is held: it may duplicate a filed one' });
  if (line.gone) return refused({ code: 'gone', message: 'the line is gone at the bank' });
  if (line.early) return refused({ code: 'before_start', message: 'the line is dated before the first date' });
  const match = await liveMatch(client, tenant, id);
  if (match) {
    const next = match.state === 'pending' ? 'send it with outbox deliver' : 'undo it first';
    return refused({ code: 'coded', message: `the line is coded already, as ${match.key} (${match.state}): ${next}` });
  }
  return line;
}

async function plan(client: PoolClient, tenant: string, id: string, parts: Part[], { maxAgeDays, about, late = {} }: Terms): Promise<Planned | Refused> {
  const line = await codableLine(client, tenant, id);
  if ('refused' in line) return line;
  const booking = bookingDay(line.date, late);
  if ('refused' in booking) return booking;
  const heldOn = booking.date;
  const accounts = await accountsOf(client, tenant);
  const tax = await taxOn(client, tenant, line.date);
  if ('refused' in tax) return tax;
  const contact = await contactOf(client, tenant, about.contact);
  if (contact && 'refused' in contact) return contact;
  const holding = accounts.find(({ role }) => role === heldRole)?.code;
  const unnamed = contact ? -1 : parts.findIndex((part) =>
    part.document === undefined && (part.held !== undefined || (part.account === holding && namesHeld(part))));
  if (unnamed >= 0) {
    return refused({ code: 'contact_needed', message: 'say whose money this is: give the customer as the contact', row: unnamed + 1 });
  }
  const transfer = await transferOf(client, tenant, { line, parts, accounts });
  if (transfer && 'refused' in transfer) return transfer;
  const amount = BigInt(line.amount);
  const valuing = { line, accounts, parts, maxAgeDays, heldOn };
  const foreign =
    line.currency === line.home
      ? undefined
      : transfer?.moves
        ? await movedValue(client, tenant, valuing, { to: transfer.to, moves: transfer.moves })
        : await foreignValue(client, tenant, valuing);
  if (foreign && 'refused' in foreign) return foreign;
  const payouts = await payoutValues(client, tenant, { line, accounts, parts, heldOn });
  if (payouts && 'refused' in payouts) return payouts;
  const terms = { date: line.date, currency: line.currency, contact: contact?.id };
  const refunds = await refundsIn(client, tenant, { line: terms, parts, accounts, registered: tax.settings !== undefined });
  if ('refused' in refunds) return refunds;
  const documents = await openDocuments(client, tenant, parts);
  const closed = parts.flatMap(({ document }) =>
    document === undefined || documents.some(({ id }) => id === document.toLowerCase()) ? [] : [document]).filter(isUuid);
  const unheld = closed.length ? await unheldAmong(client, tenant, closed) : undefined;
  if (unheld) return notHeld(unheld);
  const coding = judgeCoding(parts, {
    foreign,
    payouts,
    refunds,
    line: { date: line.date, amount, currency: line.currency, bank: line.bank },
    accounts,
    documents,
    transfer,
    invoicesOpen: await invoicesOpen(client, tenant),
    country: tax.country,
    settings: tax.settings,
  });
  if ('refused' in coding) return coding;
  const { date, currency, version } = line;
  const codes = new Map(accounts.map((account) => [account.id, account.code]));
  const names = new Map(accounts.map((account) => [account.id, account.name]));
  const valued = foreign && { rate: foreign.rate, carried: coding.carried!, bank: line.bank };
  const registration = tax.settings && tax.registration;
  const results = new Set(accounts.filter(({ type }) => type === 'income' || type === 'expense').map(({ id }) => id));
  const result = coding.lines.some(({ account }) => results.has(account));
  return {
    ...{ ...coding, date, booked: booking.date, result, amount, currency, version, registration, valued, codes, names },
    ...{ contact, note: about.note, transfer },
  };
}

export function planDigest(line: string, planned: Planned): string {
  const { date, booked, amount, currency, version, registration, lines, rows, paid, warnings, hints, valued } = planned;
  const shown = lines.map(({ account }) => [planned.codes.get(account), planned.names.get(account)]);
  const { note, contact, transfer, held, refunds } = planned;
  const digested = {
    ...{ line: line.toLowerCase(), date, amount, currency, version, registration, lines, shown, rows, paid, warnings, hints, valued },
    ...{ contact: contact && { id: contact.id, name: contact.name }, note, booked: booked === date ? undefined : booked },
    ...{ transfer: transfer && { other: transfer.other, answers: transfer.answers, shown: transfer.shown } },
    ...{ held: held?.length ? held : undefined, refunds: refunds?.length ? refunds : undefined },
  };
  const text = JSON.stringify(digested, (_, value) => (typeof value === 'bigint' ? String(value) : value));
  return hash('sha256', text, 'base64url');
}

export const proposedDigest = (line: string, planned: Planned) => planDigest(line, { ...planned, booked: planned.date });

export async function planCoding(
  database: Database,
  tenant: string,
  line: string,
  parts: Part[],
  maxAgeDays: number,
  about: Annotation = {},
  late: Late = {},
): Promise<Planned | Refused> {
  if (!isUuid(line)) return unknown;
  return database.withTenant(tenant, (client) => plan(client, tenant, line, parts, { maxAgeDays, about, late }));
}

export async function saveCoding(
  database: Database,
  tenant: string,
  line: string,
  parts: Part[],
  { by, now, seen, digest = planDigest, maxAgeDays, late, within }: By,
  about: Annotation = {},
): Promise<Saved | Refused> {
  if (!isUuid(line)) return unknown;
  return database.withTenant(tenant, async (client) => {
    await lockPostings(client, tenant);
    const booked = await within?.(client);
    if (booked && 'refused' in booked) return booked;
    const found = await storedLine(client, tenant, line);
    if (!found) return unknown;
    await lockBankAccount(client, tenant, found.account);
    const planned = await plan(client, tenant, line, parts, { maxAgeDays, about, late });
    if ('refused' in planned) return planned;
    if (seen !== undefined && seen !== digest(line, planned)) {
      return refused({ code: 'plan_changed', message: 'the coding would no longer book what was shown: plan it again' });
    }
    const earlier = await client.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM bank_matches WHERE tenant_id = $1 AND line_id = $2',
      [tenant, line],
    );
    const id = randomUUID();
    const key = bankKey(line, earlier.rows[0].count + 1);
    await client.query(
      `INSERT INTO postings (tenant_id, id, kind, external_id, posting_date, true_date) VALUES ($1, $2, 'bank', $3, $4, $5)`,
      [tenant, id, key, planned.booked, planned.booked === planned.date ? null : planned.date],
    );
    for (const [position, { account, side, amount, currency = planned.currency }] of planned.lines.entries()) {
      await client.query(
        `INSERT INTO posting_lines (tenant_id, posting_id, position, account_id, side, amount, currency)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [tenant, id, position + 1, account, side, String(amount), currency],
      );
    }
    if (planned.valued) {
      const { bank, carried } = planned.valued;
      await client.query(
        `INSERT INTO money_movements (tenant_id, posting_id, account_id, currency, moved_on, foreign_amount, home_amount,
           rate_quoted, rate_quote, rate_date, rate_source)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [
          ...[tenant, id, bank, planned.currency, planned.booked, String(planned.amount), String(carried)],
          ...rateColumns(planned),
        ],
      );
    }
    for (const { account, currency, amount, value } of planned.drawn ?? []) {
      await client.query(
        `INSERT INTO money_movements (tenant_id, posting_id, account_id, currency, moved_on, foreign_amount, home_amount)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [tenant, id, account, currency, planned.booked, String(-amount), String(-value)],
      );
    }
    const { contact, note } = planned;
    const contactId = contact && (contact.id ?? (await contactFromName(client, tenant, contact.name, now)));
    await saveMatch(client, tenant, { line, posting: id, contactId, contactName: contact?.name, note }, planned);
    const { transfer } = planned;
    if (transfer) {
      await client.query(
        'INSERT INTO bank_transfers (tenant_id, posting_id, other_bank_account_id, answers_posting_id) VALUES ($1, $2, $3, $4)',
        [tenant, id, transfer.other, transfer.answers ?? null],
      );
    }
    await record(client, { tenant, at: now, by, action: 'coded', subject: line });
    await booked?.(id);
    return { id, key };
  });
}

export function rateColumns({ valued }: Pick<Planned, 'valued'>): (string | number | null)[] {
  const { quoted = null, quote = null, date = null, source = null } = valued?.rate ?? {};
  return [quoted, quote, date, source];
}

async function saveMatch(
  client: PoolClient,
  tenant: string,
  { line, posting, contactId, contactName, note }: { line: string; posting: string; contactId?: string; contactName?: string; note?: string },
  { version, rows, paid, held = [], refunds = [], registration, currency, date, valued }: Planned,
): Promise<void> {
  const match = randomUUID();
  await client.query(
    `INSERT INTO bank_matches (tenant_id, id, line_id, line_version, posting_id, contact_id, contact_name, note)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [tenant, match, line, version, posting, contactId ?? null, contactName ?? null, note ?? null],
  );
  for (const row of rows) {
    const id = randomUUID();
    const home = row.home ?? row;
    const amounts = [row.net, row.tax, row.gross, home.net, home.tax, home.gross].map(String);
    await client.query(
      `INSERT INTO tax_rows (tenant_id, id, match_id, registration_id, position, direction, code, reason, supply_info,
         currency, net, tax, gross, home_net, home_tax, home_gross, rate_quoted, rate_quote, rate_date, rate_source)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20)`,
      [
        ...[tenant, id, match, registration, row.position, row.direction, row.code, row.reason, row.supplyInfo],
        ...[currency, ...amounts, ...(row.rate ?? rateColumns({ valued }))],
      ],
    );
    await saveDue(client, tenant, { taxRow: id, net: row.net, tax: row.tax, gross: row.gross }, posting, date, home);
  }
  for (const { position, kind, amount, home, currency } of held) {
    await client.query(
      `INSERT INTO money_held (tenant_id, match_id, position, kind, currency, amount, home_amount)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [tenant, match, position, kind, currency, String(amount), String(home)],
    );
  }
  for (const { position, from, part, amount, home } of refunds) {
    await client.query(
      `INSERT INTO money_held_use (tenant_id, match_id, position, held_match_id, held_position, amount, home_amount)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [tenant, match, position, from, part, String(amount), String(home)],
    );
  }
  for (const { position, document, amount: allocated, released, dues } of paid) {
    await client.query(
      `INSERT INTO allocations (tenant_id, match_id, position, document_id, amount, home_released)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [tenant, match, position, document, String(allocated), released === undefined ? null : String(released)],
    );
    for (const due of dues) await saveDue(client, tenant, due, posting, date, due.home);
  }
}

export async function saveDue(
  client: PoolClient,
  tenant: string,
  due: Due,
  posting: string,
  date: string,
  home: Pick<Due, 'net' | 'tax' | 'gross'> = due,
): Promise<void> {
  const amounts = [due.net, due.tax, due.gross, home.net, home.tax, home.gross].map(String);
  await client.query(
    `INSERT INTO tax_dues (tenant_id, id, tax_row_id, posting_id, due_date, net, tax, gross, home_net, home_tax, home_gross)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [tenant, randomUUID(), due.taxRow, posting, date, ...amounts],
  );
}
