import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { status } from '@grpc/grpc-js';
import { servedMethods } from '../../../../libs/platform-target/src/method-table.ts';
import { addBankAccount, bankAccounts } from '../../src/bank/accounts.ts';
import { saveCoding } from '../../src/bank/coding.ts';
import { importStatement } from '../../src/bank/lines.ts';
import { closeBooks } from '../../src/books/close.ts';
import { bookJournal, journalKey } from '../../src/books/journal.ts';
import type { Late } from '../../src/books/first-open-day.ts';
import { dayAfter } from '../../src/dates.ts';
import { Database } from '../../src/database/database.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';
import { approveInvoice } from '../../src/documents/approve-invoice.ts';
import { approveDraft } from '../../src/documents/approve.ts';
import { addCredit } from '../../src/documents/credits.ts';
import { payOther, refundThroughGateway, undoOtherPayment, undoRefund } from '../../src/documents/paid-other.ts';
import { useHeld } from '../../src/documents/held-use.ts';
import { setOff } from '../../src/documents/set-off.ts';
import { createDraft } from '../../src/documents/drafts.ts';
import { createInvoiceDraft, readInvoiceFields } from '../../src/documents/invoice-drafts.ts';
import { billKey, keyOf } from '../../src/invoices/booking.ts';
import type { DeliveryRequest } from '../../src/invoices/delivery.ts';
import type { Refused } from '../../src/refusal.ts';
import { dismissHeld, leaveOutHeld, listHeld, releaseHeld } from '../../src/invoices/held.ts';
import { invoiceMethods, invoiceService } from '../../src/invoices/service.ts';
import { submitUndo } from '../../src/bank/submit-coding.ts';
import { cashMonths } from '../../src/reports/cash-months.ts';
import { checkCashMonths } from './cash.ts';
import { bookCreditAgain, bookJournalAgain, bookPaymentAgain, markDealt } from '../../src/menu/again.ts';
import { listRefused } from '../../src/menu/refused.ts';
import { patient } from '../../src/outbox/attempt.ts';
import { deliverPending } from '../../src/outbox/deliver.ts';
import { postingStore } from '../../src/outbox/store.ts';
import { owed } from '../../src/reports/owed.ts';
import { unpaidTax } from '../../src/tax/account-check.ts';
import { creditedLine } from '../../src/documents/credited.ts';
import { countedOn, supplyJoins } from '../../src/tax/filed.ts';
import { markExternal } from '../../src/tax/filing.ts';
import { setTax } from '../../src/tax/settings.ts';
import { memoryLedger } from '../memory-ledger.ts';
import { answer as ledgerAnswer } from '../outbox.ts';
import {
  amountOf,
  atHome,
  billDueRange,
  credited,
  datedRanges,
  dayFrom,
  dueRange,
  gstOn,
  gstWithin,
  homeOf,
  owing,
  payoutFrom,
  partOf,
  paidOn,
  paymentAnswer,
  quoteOf,
  released,
  suppliedFrom,
  taxRange,
  thousandthsOn,
  total,
  type Currency,
  type Carried,
  type Invoice,
  type Payout,
  everyDayFrom,
  homeLeft,
  sumOf,
} from './expected.ts';
import { contacts, firstDay, foreign, lastDay, type Payment, type Step } from './steps.ts';

const now = new Date(`${lastDay}T00:00:00Z`);
const decimal = (cents: bigint) => `${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`;
const signed = (cents: bigint) => (cents < 0n ? `-${decimal(-cents)}` : decimal(cents));
const money = (amount: bigint, currency: Currency) => ({ amount: String(amount), currency });
const codes = { receivable: '610', sales: '200', tax: '820', pending: '830', clearing: '630', result: '498', held: '250', bank: '100', second: '110', moving: '850', other: '990', sundry: '991', fees: '400', costs: '429', payable: '800', funds: '970' };
const mapping = { skip: 0, date: { column: 'Date', format: 'DD/MM/YYYY' as const }, amount: 'Amount', description: ['Payee'] };
const gateways = { NZD: '620', USD: '621', EUR: '622' };
const currencies = ['NZD', ...foreign] as const;

type Sent = { request: DeliveryRequest; answer: string; dismissed?: true };
type Kept = Invoice & { id: string; accepted: DeliveryRequest['payments']; sent: Sent[]; typed?: true; takenBack?: bigint; late?: boolean; out?: boolean; back?: DeliveryRequest['payments'] };
export type Reached = Map<string, number>;
export type Basis = 'payments' | 'invoice';
type Bill = Invoice & { id: string; own: bigint; ownAttempts: number; setOffs: number; creditedOn?: string; standing: symbol[]; centsLeft: bigint };
type Stopped = {
  what: 'payment' | 'credit note' | 'journal';
  key: string;
  day: string;
  stops: () => string | undefined;
  book: (posting: string, when: Late) => Promise<'booked' | Refused | undefined>;
  take: () => void;
};

export async function testDatabase() {
  const name = `test_${randomUUID().replaceAll('-', '')}`;
  const at = (user: string, database = name) => ({ connectionString: `postgres://${user}@postgres:5432/${database}` });
  async function connected(user: string, work: (client: pg.Client) => Promise<unknown>, database = name) {
    const client = new pg.Client(at(user, database));
    await client.connect();
    try {
      await work(client);
    } finally {
      await client.end();
    }
  }
  await connected('postgres', (client) => client.query(`CREATE DATABASE ${name} OWNER accounting_migrator`), 'postgres');
  await connected('accounting_migrator', (client) => migrate(client, loadMigrations()));
  const server = new Database(new pg.Pool(at('accounting_server')));
  const drop = async () => {
    await server.close();
    await connected('postgres', (client) => client.query(`DROP DATABASE ${name}`), 'postgres');
  };
  return { server, drop };
}

const suppliedOn = (day: string, payments: DeliveryRequest['payments']) =>
  payments.reduce((earliest, { date }) => (date < earliest ? date : earliest), day);

const daysOfRates = everyDayFrom(firstDay);

async function newBooks(server: Database, basis: Basis) {
  const tenant = randomUUID();
  const inTenant = (text: string, values: unknown[] = []) =>
    server.withTenant(tenant, async (client) => (await client.query(text, values)).rows);
  await inTenant("INSERT INTO books VALUES ($1, 'ledger', 'NZ', 'NZD', 'Pacific/Auckland')", [tenant]);
  const ids = Object.fromEntries(Object.values(codes).map((code) => [code, randomUUID()]));
  for (const [code, type, role] of [
    [codes.receivable, 'asset', 'receivable'],
    [codes.sales, 'income', 'sales'],
    [codes.tax, 'liability', 'tax'],
    [codes.pending, 'liability', 'tax_pending'],
    [codes.clearing, 'asset', 'fx_clearing'],
    [codes.held, 'liability', 'money_held'],
    [codes.result, 'expense', 'fx_result'],
    [codes.bank, 'asset', null],
    [codes.second, 'asset', null],
    [codes.moving, 'asset', 'transfers'],
    [codes.other, 'expense', null],
    [codes.sundry, 'income', null],
    [codes.fees, 'expense', null],
    [codes.costs, 'expense', null],
    [codes.payable, 'liability', 'payable'],
    [codes.funds, 'equity', null],
    ...Object.values(gateways).map((code) => [code, 'asset', 'gateway_clearing']),
  ]) {
    ids[code!] ??= randomUUID();
    await inTenant('INSERT INTO accounts (tenant_id, id, code, name, type, role) VALUES ($1, $2, $3, $3, $4, $5)', [
      tenant,
      ids[code!],
      code,
      type,
      role,
    ]);
  }
  for (const [currency, code] of Object.entries(gateways)) {
    await inTenant(
      `INSERT INTO gateways (tenant_id, gateway, currency, account_id, set_by, set_at)
       VALUES ($1, 'card', $2, $3, 'test', now())`,
      [tenant, currency, ids[code]],
    );
  }
  for (const currency of foreign) {
    await inTenant(
      `INSERT INTO rates (tenant_id, operator, currency, rate_date, number, quoted, quote, source)
       SELECT $1, 'test', $2, day, 1, quoted / 1000.0, $3, 'made up' FROM unnest($4::date[], $5::int[]) AS given (day, quoted)`,
      [tenant, currency, quoteOf[currency], daysOfRates, daysOfRates.map((day) => Number(thousandthsOn(currency, day)))],
    );
  }
  await inTenant("INSERT INTO balance_dates (tenant_id, starts_on, month) VALUES ($1, '1900-01-01', 3)", [tenant]);
  const given = { from: firstDay, basis, filingMonths: '1', cycleEndMonth: '3' };
  assert.equal(await setTax(server, tenant, given, { by: 'test', now }), true);
  const account = async (code: string) => {
    const added = await addBankAccount(server, tenant, { code, label: `Bank ${code}`, firstDate: firstDay, mapping }, { operator: 'test' });
    assert.ok(!('refused' in added));
    return (await bankAccounts(server, tenant, code))[0]!;
  };
  return { tenant, inTenant, banks: [await account(codes.bank), await account(codes.second)] };
}

export async function keep(server: Database, steps: Step[], reached: Reached = new Map(), basis: Basis = 'payments') {
  const { tenant, inTenant, banks } = await newBooks(server, basis);
  const ledger = memoryLedger();
  const invoices: Kept[] = [];
  const payouts: Payout[] = [];
  const coded: { line: string; day: string; key: string; what: string; label: string; back: () => void; again?: () => Promise<unknown>; adjusted?: () => boolean; used?: () => boolean }[] = [];
  const bookedOn = (day: string) => (day > closed ? day : open());
  const directly = new Map<string, bigint>();
  let inMoving = 0n;
  let onSecond = 0n;
  const bills: Bill[] = [];
  const byHand: { id: string; document: string; day: string; label: string; what: string; undo: typeof undoRefund; bills?: Bill[]; creditsThen?: bigint; back: () => void }[] = [];
  const refundAttempts = new Map<string, number>();
  const byItsPage: { key: string; what: 'own' | 'refund' | 'set off' | 'use' }[] = [];
  type Deposit = { id: string; contact: number; person: string; day: string; amount: bigint; used: bigint; tax: bigint; taxBack: bigint; gone?: true };
  const deposits: Deposit[] = [];
  const useAttempts = new Map<string, number>();
  const actor = { operator: 'test' };
  let sequence = 0;
  const refusing = new Set<string>();
  const stopped: Stopped[] = [];
  const settled: (Pick<Stopped, 'book'> & { posting: string; dealt?: true })[] = [];
  let journalled = 0n;
  const by = { by: 'test', now };
  const user = randomUUID();
  await inTenant("INSERT INTO users (tenant_id, id, name) VALUES ($1, $2, 'Sam')", [tenant, user]);
  let closed = '';
  const open = () => (closed ? dayAfter(closed) : firstDay);
  const late = (): Late => (closed ? { lockedThrough: closed, bookOn: open() } : {});

  const onOpenDay = async <T extends object>(day: string, run: (late: Late) => Promise<T>, what: string): Promise<T> => {
    if (day > closed) return run({ lockedThrough: closed || undefined });
    const unnamed = await run({ lockedThrough: closed });
    const code = 'refused' in unnamed ? (unnamed.refused as { code: string }[])[0]!.code : 'booked';
    assert.equal(code, 'period_locked', `${what} in a closed period`);
    reach('first open day');
    return run(late());
  };

  const service = invoiceService(server, () => {}, 4, () => now);
  const receive = servedMethods([service], invoiceMethods)[1]!.handler;
  const send = async (request: DeliveryRequest) => {
    const answer: any = await receive(request, { tenant, sub: 'billing' } as never, () => {});
    const outcome = answer.outcome.replace('INVOICE_OUTCOME_', '');
    return answer.held_reason ? `${outcome} ${answer.held_reason}` : outcome;
  };

  const request = (invoice: Kept, payments: DeliveryRequest['payments']): DeliveryRequest => ({
    contact: {
      source_id: contacts[invoice.contact]!,
      changed_at: `${firstDay}T00:00:00Z`,
      name: `Customer ${invoice.contact}`,
      email: '',
      country: 'NZ',
      address_lines: [],
      tax_number: '',
    },
    invoice: {
      id: invoice.id,
      number: invoice.number,
      billing_date: invoice.day,
      total: money(total(invoice), invoice.currency),
      tax_total: money(sumOf(invoice.lines, ({ tax }) => tax), invoice.currency),
      closed: false,
      lines: invoice.lines.map(({ net, tax }) => ({
        description: 'Work',
        net: money(net, invoice.currency),
        tax: money(tax, invoice.currency),
        treatment: 'TAX_TREATMENT_UNSPECIFIED',
        zero_rating_ground: '',
      })),
    },
    payments,
    credit_notes: [],
    applied_credits: [],
    refunds: [],
    sent_at: new Date(Date.parse('2026-07-01T00:00:00Z') + ++sequence * 1000).toISOString(),
  });

  const payment = (made: Payment, amount: bigint, currency: Currency, from: string) =>
    ({ id: `p${++sequence}`, gateway: 'card', date: paidOn(made, from), amount: money(amount, currency), applied_amount: null, fee: null });

  const deliver = async (invoice: Kept, asked: DeliveryRequest, expected: string) => {
    assert.equal(await send(asked), expected, `the answer for ${invoice.number}`);
    invoice.sent.push({ request: asked, answer: expected });
  };

  const refuse = (item: Stopped) => {
    refusing.add(item.key);
    stopped.push(item);
  };

  const paidBy = (invoice: Kept, payments: DeliveryRequest['payments']) => {
    invoice.paid += sumOf(payments, (one) => BigInt(one.amount!.amount));
    invoice.paidDays.push(...payments.map(({ date }) => date));
    invoice.received += sumOf(payments, (one) => homeOf(BigInt(one.amount!.amount), invoice.currency, one.date));
    if (invoice.released === undefined) return;
    invoice.released = partOf(homeLeft(invoice), invoice.paid, total(invoice) - credited(invoice));
    reach('foreign paid after a credit');
  };

  const creditHome = async (number: string) => {
    const [stored] = await inTenant(
      `SELECT sum(x.home_gross)::text AS home FROM credit_notes n
       JOIN credit_lines x ON x.tenant_id = n.tenant_id AND x.credit_id = n.id
       JOIN postings p ON p.tenant_id = n.tenant_id AND p.id = n.posting_id AND p.state <> 'refused'
       WHERE n.number = $1`,
      [number],
    );
    return stored.home === null ? undefined : BigInt(stored.home);
  };

  const refusePayment = (invoice: Kept, one: DeliveryRequest['payments'][number]) => {
    const amount = BigInt(one.amount!.amount);
    refuse({
      what: 'payment',
      key: keyOf('pay', JSON.stringify([one.gateway, one.id])),
      day: one.date,
      stops: () => (amount > total(invoice) - credited(invoice) - invoice.paid ? 'owes_less' : undefined),
      book: (posting, when) => bookPaymentAgain(server, 4, { tenant, posting, user, now, late: when }),
      take: () => paidBy(invoice, [one]),
    });
  };

  const lastBooked = (payments: DeliveryRequest['payments']) =>
    payments.toSorted((a, b) => a.date.localeCompare(b.date) || JSON.stringify([a.gateway, a.id]).localeCompare(JSON.stringify([b.gateway, b.id]))).at(-1)!;

  const pay = async (invoice: Kept, made: Payment[], old?: true, refused?: true) => {
    let amount = 0n;
    const added = made.map((one) => {
      const given = amountOf(owing(invoice) - amount, one.amount);
      amount += given;
      return payment(one, given, invoice.currency, old && !invoice.unbooked ? firstDay : open());
    });
    if (invoice.out) {
      await deliver(invoice, request(invoice, added), 'HELD DISMISSED_BEFORE');
      invoice.back = added;
      return reach('paid when left out');
    }
    const expected = paymentAnswer(invoice, sumOf(invoice.accepted, (one) => BigInt(one.amount!.amount)), amount);
    const shutOut = expected === 'ACCEPTED' && !invoice.unbooked && added.some(({ date }) => date <= closed);
    await deliver(invoice, request(invoice, [...invoice.accepted, ...added]), shutOut ? 'HELD PERIOD_CLOSED' : expected);
    if (shutOut) {
      const { content } = await heldItem(invoice);
      const done = await releaseHeld(server, tenant, invoice.id, content, 'the cause is gone', by, 4, late());
      assert.equal('refused' in done ? done.refused[0]!.code : done.outcome, 'ACCEPTED', `release of a payment of ${invoice.number}`);
      invoice.sent.at(-1)!.answer = 'ACCEPTED';
      reach('late payment');
    }
    if (expected !== 'ACCEPTED') return;
    if (invoice.sent.filter(({ answer }) => answer === 'ACCEPTED').length === 1) invoice.supplied = suppliedOn(invoice.day, added);
    invoice.accepted = [...invoice.accepted, ...added];
    const stoppedNow = refused && !invoice.unbooked ? lastBooked(added) : undefined;
    paidBy(invoice, added.filter((one) => one !== stoppedNow));
    if (stoppedNow) refusePayment(invoice, stoppedNow);
  };

  const carriedIn = (currency: Currency): Carried => {
    const into = invoices.filter((invoice) => !invoice.unbooked && invoice.currency === currency);
    const out = payouts.filter((payout) => payout.currency === currency);
    return {
      foreign: sumOf(into, ({ paid }) => paid) - sumOf(out, ({ taken }) => taken),
      home: sumOf(into, ({ received }) => received) - sumOf(out, ({ value }) => value),
    };
  };

  const bankLine = async (day: string, amount: bigint, description: string, bank = banks[0]!) => {
    const file = Buffer.from(description);
    const lines = [{ row: 2, date: day, amount, description }];
    const upload = (add: number[]) => importStatement(server, tenant, bank, { file, lines, add, save: true, by: actor });
    let imported = await upload([]);
    if (!('refused' in imported) && !imported.upload) {
      assert.equal(imported.lines[0]!.verdict, 'possible', description);
      imported = await upload([2]);
    }
    assert.ok(!('refused' in imported) && imported.upload, description);
    const [found] = await inTenant('SELECT line_id AS line FROM bank_line_versions WHERE description = $1', [description]);
    return found.line as string;
  };

  const reach = (what: string) => reached.set(what, (reached.get(what) ?? 0) + 1);

  const approve = async (step: Extract<Step, { kind: 'bill' }>) => {
    const made = bills.length + 1;
    const id = randomUUID();
    const day = dayFrom(firstDay, step.day);
    const currency: Currency = step.currency ?? 'NZD';
    const lines = step.amounts.map((given) => {
      const gross = BigInt(given);
      return { net: gross - gstWithin(gross), tax: gstWithin(gross), credited: 0n, credits: 0n, creditedHome: 0n };
    });
    const fields = {
      supplier: `Supplier ${step.contact}`,
      number: `B-${made}`,
      date: day,
      dueDate: null,
      currency,
      reference: null,
      note: null,
      lines: step.amounts.map((amount) => ({ description: 'Goods', amount, account: codes.costs, taxCode: 'standard_purchase', tax: null })),
    };
    const drafted = await createDraft(server, tenant, id, fields, { by: actor, now });
    assert.ok('draft' in drafted, `the draft of ${fields.number}`);
    const asked = { id, revision: drafted.draft.revision, supplyInfo: 'held' as const, anyway: 'made up' };
    const approved = await onOpenDay(day, (when) => approveDraft(server, null, tenant, { ...asked, ...when }, { by: actor, now, maxAgeDays: 4 }), fields.number);
    assert.ok('id' in approved, `${fields.number}: ${JSON.stringify(approved)}`);
    const unbooked = Boolean(step.refused);
    bills.push({ id, day, supplied: day, number: fields.number, contact: step.contact, currency, lines, paid: 0n, received: 0n, unbooked, paidDays: [], credits: [], own: 0n, ownAttempts: 0, setOffs: 0, standing: [], centsLeft: 0n });
    if (currency !== 'NZD') reach('foreign bill');
    if (step.refused) refusing.add(billKey(id));
  };

  const standingPayment = (bill: Bill) => {
    const payment = Symbol();
    bill.standing.push(payment);
    return () => {
      if (bill.standing.at(-1) !== payment) bill.centsLeft += 1n;
      bill.standing.splice(bill.standing.indexOf(payment), 1);
      if (!bill.standing.length) bill.centsLeft = 0n;
    };
  };

  const paidFrom = (bill: Bill) => (basis === 'invoice' ? firstDay : bill.day);

  const settle = async (step: Extract<Step, { kind: 'settle' }>) => {
    if (!bills.length) return;
    const bill = bills[step.of % bills.length]!;
    const left = owing(bill);
    const amount = amountOf(left, step.amount);
    const description = `Payment ${++sequence}`;
    const day = dayFrom(paidFrom(bill), step.day);
    const spent = homeOf(amount, bill.currency, day);
    const line = await bankLine(day, -spent, description);
    const settles = bill.currency === 'NZD' ? undefined : `-${decimal(amount)}`;
    const part = { document: bill.id, amount: `-${decimal(spent)}`, ...(settles && { settles }) };
    const booked = bookedOn(day);
    const saved = await onOpenDay(day, (when) => saveCoding(server, tenant, line, [part], { by: actor, now, maxAgeDays: 4, late: when }), description);
    const expected = bill.unbooked ? 'entry_refused' : left === 0n ? 'paid_already' : amount > left ? 'outstanding' : 'saved';
    const answered = 'id' in saved ? 'saved' : 'refused' in saved ? saved.refused[0]!.code : JSON.stringify(saved);
    assert.equal(answered, expected, `${description} of ${amount} with ${left} left on ${bill.number}`);
    reach(`bill ${expected}`);
    if (expected !== 'saved') return;
    const share = settles ? partOf(homeLeft(bill), bill.paid + amount, total(bill) - credited(bill)) - released(bill) : 0n;
    if (settles) bill.released = released(bill) + share;
    bill.paid += amount;
    bill.received += spent;
    bill.paidDays.push(day);
    const unstand = standingPayment(bill);
    if (settles) reach('foreign bill paid');
    const back = () => {
      unstand();
      bill.paidDays.splice(bill.paidDays.indexOf(day), 1);
      bill.paid -= amount;
      bill.received -= spent;
      if (settles) bill.released! -= share;
    };
    const creditsThen = credited(bill);
    const adjusted = () => credited(bill) > creditsThen;
    coded.push({ line, day: booked, key: (saved as { key: string }).key, what: description, label: 'bill payment', back, adjusted });
  };

  const codeLine = async (day: string, line: string, parts: Parameters<typeof saveCoding>[3], what: string) => {
    const save = (when: Late) => saveCoding(server, tenant, line, parts, { by: actor, now, maxAgeDays: 4, late: when });
    const saved = await onOpenDay(day, save, what);
    assert.ok('id' in saved, `${what}: ${JSON.stringify(saved)}`);
    return saved.key;
  };

  const codeMoney = async (line: string, day: string, amount: bigint, account: string, on: number) => {
    const what = `money ${amount} on ${day}`;
    const booked = bookedOn(day);
    const key = await codeLine(day, line, [{ account, amount: signed(amount), tax: 'outside' }], what);
    directly.set(account, (directly.get(account) ?? 0n) + amount);
    const second = on ? amount : 0n;
    onSecond += second;
    const back = () => {
      directly.set(account, directly.get(account)! - amount);
      onSecond -= second;
    };
    const again = () => codeMoney(line, day, amount, account === codes.other ? codes.sundry : codes.other, on);
    coded.push({ line, day: booked, key, what, label: 'money', back, again });
  };

  const takeMoney = async (step: Extract<Step, { kind: 'money' }>) => {
    const day = dayFrom(firstDay, step.day);
    const amount = BigInt(step.amount);
    const line = await bankLine(day, amount, `Money ${++sequence}`, banks[step.account]);
    await codeMoney(line, day, amount, codes.other, step.account);
    reach(amount < 0n ? 'money out' : 'money in');
  };

  const codeSide = async (line: string, day: string, amount: bigint, to: number, named?: string) => {
    const what = `transfer ${amount} on ${day}`;
    const code = to ? codes.second : codes.bank;
    const booked = bookedOn(day);
    const key = await codeLine(day, line, [{ account: code, amount: signed(amount), tax: 'outside', ...(named && { other: named }) }], what);
    const second = to ? 0n : amount;
    inMoving += amount;
    onSecond += second;
    const back = () => {
      inMoving -= amount;
      onSecond -= second;
    };
    coded.push({ line, day: booked, key, what, label: 'transfer', back, again: () => codeSide(line, day, amount, to) });
  };

  const move = async (step: Extract<Step, { kind: 'move' }>) => {
    const day = dayFrom(firstDay, step.day);
    const amount = BigInt(step.amount);
    const out = await bankLine(day, -amount, `Out ${++sequence}`, banks[step.from]);
    await codeSide(out, day, -amount, 1 - step.from);
    if (step.half) return reach('transfer on its way');
    const arrives = dayFrom(day, step.gap);
    const arrived = await bankLine(arrives, amount, `In ${++sequence}`, banks[1 - step.from]);
    await codeSide(arrived, arrives, amount, step.from, out);
    reach(arrives.slice(0, 7) === day.slice(0, 7) ? 'transfer' : 'transfer over a month end');
  };

  const undoLine = async ({ of, again }: Extract<Step, { kind: 'undo' }>) => {
    if (!coded.length) return;
    const [taken] = coded.splice(of % coded.length, 1) as [(typeof coded)[number]];
    const { line, key, day, what, label, back } = taken;
    const done = await onOpenDay(day, async (when) => (await submitUndo(server, { tenant, user, line, key, late: when }))!, `undoing ${what}`);
    if (taken.adjusted?.() && 'refused' in done && done.refused[0]!.code === 'credit_adjusted') {
      coded.push(taken);
      return reach(`${label} held by a credit`);
    }
    if (taken.used?.()) {
      assert.equal('refused' in done && done.refused[0]!.code, 'used', `undoing ${what}`);
      coded.push(taken);
      return reach('deposit held by its use');
    }
    assert.ok('undo' in done, `undoing ${what}: ${JSON.stringify(done)}`);
    back();
    reach(`${label} undone`);
    if (!again || !taken.again) return;
    await book();
    await taken.again();
    reach(`${label} coded again`);
  };

  const payOwn = async (step: Extract<Step, { kind: 'own' }>) => {
    if (!bills.length) return;
    const bill = bills[step.of % bills.length]!;
    const left = owing(bill);
    const amount = amountOf(left, step.amount);
    const day = dayFrom(paidFrom(bill), step.day);
    const asked = { id: randomUUID(), date: day, account: codes.funds, amount: String(amount) };
    const what = `own money ${amount} on ${day} with ${left} left on ${bill.number}`;
    const pay = async (when: Late) => (await payOther(server, null, tenant, bill.id, asked, { by: actor, now, maxAgeDays: 4, ...when }))!;
    const barred = bill.unbooked || bill.currency !== 'NZD';
    const booked = day > closed ? day : open();
    const saved = barred ? await pay({ lockedThrough: closed || undefined }) : await onOpenDay(day, pay, what);
    const expected = bill.unbooked ? 'entry_refused' : bill.currency !== 'NZD' ? 'not-built' : left === 0n ? 'paid_already' : amount > left ? 'outstanding' : 'saved';
    const answered = 'id' in saved ? 'saved' : saved.refused[0]!.code;
    assert.equal(answered, expected, what);
    reach(`own ${expected}`);
    if (expected !== 'saved') return;
    const key = `acc:paid/${bill.id}/${++bill.ownAttempts}`;
    if (step.refused) {
      refusing.add(key);
      byItsPage.push({ key, what: 'own' });
      return reach('own refused');
    }
    bill.paid += amount;
    bill.own += amount;
    bill.paidDays.push(day);
    const unstand = standingPayment(bill);
    const back = () => {
      unstand();
      bill.paidDays.splice(bill.paidDays.indexOf(day), 1);
      bill.paid -= amount;
      bill.own -= amount;
    };
    byHand.push({ id: asked.id, document: bill.id, day: booked, label: 'own', what: `own money ${amount} on ${bill.number}`, undo: undoOtherPayment, bills: [bill], creditsThen: credited(bill), back });
  };

  const refund = async (step: Extract<Step, { kind: 'refund' }>) => {
    const booked = invoices.filter(({ unbooked, currency }) => !unbooked && currency === 'NZD');
    const overpaid = booked.filter((invoice) => owing(invoice) < 0n);
    const among = overpaid.length && step.of % 5 ? overpaid : booked;
    if (!among.length) return;
    const invoice = among[step.of % among.length]!;
    const owedBack = -owing(invoice);
    const amount = amountOf(owedBack, step.amount);
    const day = dayFrom(invoice.day, step.day);
    const asked = { id: randomUUID(), date: day, account: gateways.NZD, amount: String(amount) };
    const what = `refund ${amount} on ${day} with ${owedBack} owed back on ${invoice.number}`;
    const document = await documentOf(invoice);
    const send = async (when: Late) => (await refundThroughGateway(server, null, tenant, document, asked, { by: actor, now, maxAgeDays: 4, ...when }))!;
    const entry = day > closed ? day : open();
    const saved = owedBack > 0n ? await onOpenDay(day, send, what) : await send({ lockedThrough: closed || undefined });
    const expected = owedBack <= 0n ? 'not_owed' : amount > owedBack ? 'outstanding' : 'saved';
    const answered = 'id' in saved ? 'saved' : saved.refused[0]!.code;
    assert.equal(answered, expected, what);
    reach(`refund ${expected}`);
    if (expected !== 'saved') return;
    const attempt = (refundAttempts.get(document) ?? 0) + 1;
    refundAttempts.set(document, attempt);
    if (step.refused) {
      const key = `acc:refund/${document}/${attempt}`;
      refusing.add(key);
      byItsPage.push({ key, what: 'refund' });
      return reach('refund refused');
    }
    const home = partOf(invoice.received, amount, invoice.paid);
    invoice.paid -= amount;
    invoice.received -= home;
    const back = () => {
      invoice.paid += amount;
      invoice.received += home;
    };
    byHand.push({ id: asked.id, document, day: entry, label: 'refund', what, undo: undoRefund, back });
  };

  const typeInvoice = async (step: Extract<Step, { kind: 'typed' }>) => {
    const id = randomUUID();
    const day = dayFrom(firstDay, step.day);
    const gross = BigInt(step.amount);
    const fields = readInvoiceFields({
      customer: `Customer ${step.contact}`,
      date: day,
      currency: 'NZD',
      lines: [{ description: 'Work', amount: step.amount, account: codes.sales, taxCode: 'standard_sale' }],
    })!;
    const drafted = await createInvoiceDraft(server, tenant, id, fields, { by: actor, now });
    assert.ok('draft' in drafted, 'the draft of a typed invoice');
    const asked = { id, revision: drafted.draft.revision };
    const approved = await onOpenDay(day, (when) => approveInvoice(server, null, tenant, { ...asked, ...when }, { by: actor, now, maxAgeDays: 4 }), 'a typed invoice');
    assert.ok('id' in approved, `a typed invoice: ${JSON.stringify(approved)}`);
    const lines = [{ net: gross - gstWithin(gross), tax: gstWithin(gross), credited: 0n, credits: 0n, creditedHome: 0n }];
    invoices.push({
      ...{ id, number: approved.number, contact: step.contact, day, supplied: day, currency: 'NZD', lines, typed: true },
      ...{ paid: 0n, received: 0n, unbooked: false, paidDays: [], credits: [], accepted: [], sent: [] },
    });
    reach('invoice typed');
  };

  const takeDeposit = async (step: Extract<Step, { kind: 'deposit' }>) => {
    const booked = invoices.filter(({ unbooked, out, currency }) => !unbooked && !out && currency === 'NZD');
    if (basis === 'invoice' || !booked.length) return;
    const invoice = booked[step.of % booked.length]!;
    const [found] = await inTenant('SELECT contact_id AS person FROM documents WHERE id = $1', [await documentOf(invoice)]);
    const day = dayFrom(firstDay, step.day);
    const amount = BigInt(step.amount);
    const line = await bankLine(day, amount, `Deposit ${++sequence}`);
    const parts = [{ account: codes.held, amount: signed(amount), held: 'deposit', tax: 'standard_sale' }];
    const contact = { id: found.person as string, name: `Customer ${invoice.contact}` };
    const what = `deposit ${amount} on ${day}`;
    const save = (when: Late) => saveCoding(server, tenant, line, parts, { by: actor, now, maxAgeDays: 4, late: when }, { contact });
    const entry = bookedOn(day);
    const saved = await onOpenDay(day, save, what);
    assert.ok('id' in saved, `${what}: ${JSON.stringify(saved)}`);
    const [match] = await inTenant('SELECT id FROM bank_matches WHERE posting_id = $1', [saved.id]);
    const deposit: Deposit = { id: match.id as string, contact: invoice.contact, person: found.person, day, amount, used: 0n, tax: gstWithin(amount), taxBack: 0n };
    deposits.push(deposit);
    const back = () => void (deposit.gone = true);
    coded.push({ line, day: entry, key: saved.key, what, label: 'deposit', back, used: () => deposit.used > 0n });
    reach('deposit taken');
  };

  const useDeposit = async (step: Extract<Step, { kind: 'use' }>) => {
    const standing = deposits.filter(({ gone }) => !gone);
    if (!standing.length) return;
    const deposit = standing[step.of % standing.length]!;
    const among = invoices.filter(({ unbooked, out, currency, contact, typed }) => typed && !unbooked && !out && currency === 'NZD' && contact === deposit.contact);
    if (!among.length) return;
    const invoice = among[step.to % among.length]!;
    const [left, owes] = [deposit.amount - deposit.used, owing(invoice)];
    const room = left < owes ? left : owes;
    const amount = amountOf(room, step.amount);
    if (amount <= 0n) return;
    const first = deposit.day > invoice.day ? deposit.day : invoice.day;
    const day = dayFrom(first, step.day);
    const asked = { id: randomUUID(), date: day, from: deposit.id, part: 1, amount: String(amount) };
    const what = `using ${amount} of ${left} held on ${invoice.number}, which owes ${owes}, on ${day}`;
    const document = await documentOf(invoice);
    const send = async (when: Late) => (await useHeld(server, null, tenant, document, asked, { by: actor, now, maxAgeDays: 4, ...when }))!;
    const entry = day > closed ? day : open();
    const expected = amount > left ? 'outstanding' : owes === 0n ? 'paid_already' : amount > owes ? 'outstanding' : 'saved';
    const saved = amount > left ? await send({ lockedThrough: closed || undefined }) : await onOpenDay(day, send, what);
    const answered = 'id' in saved ? 'saved' : saved.refused[0]!.code;
    assert.equal(answered, expected, what);
    reach(`use ${expected}`);
    if (expected !== 'saved') return;
    const attempt = (useAttempts.get(document) ?? 0) + 1;
    useAttempts.set(document, attempt);
    if (step.refused) {
      const key = `acc:held-use/${document}/${attempt}`;
      refusing.add(key);
      byItsPage.push({ key, what: 'use' });
      return reach('use refused');
    }
    const taxBack = partOf(deposit.tax, deposit.used + amount, deposit.amount) - deposit.taxBack;
    const add = (times: 1n | -1n) => {
      deposit.used += times * amount;
      deposit.taxBack += times * taxBack;
      invoice.paid += times * amount;
      invoice.received += times * amount;
    };
    add(1n);
    invoice.paidDays.push(entry);
    const back = () => {
      add(-1n);
      invoice.takenBack = (invoice.takenBack ?? 0n) + 1n;
      invoice.paidDays.splice(invoice.paidDays.indexOf(entry), 1);
    };
    byHand.push({ id: asked.id, document, day: entry, label: 'use', what, undo: undoRefund, back });
  };

  const takeBack = async (step: Extract<Step, { kind: 'takeback' }>) => {
    if (!byHand.length) return;
    const [taken] = byHand.splice(step.of % byHand.length, 1) as [(typeof byHand)[number]];
    const { id, document, day, label, what, undo, back } = taken;
    const asked = { document, payment: id };
    const done = await onOpenDay(day, async (when) => (await undo(server, null, tenant, { ...asked, ...when }, { by: actor, now }))!, `taking back ${what}`);
    const adjusted = taken.bills && taken.bills.reduce((sum, bill) => sum + credited(bill), 0n) > taken.creditsThen!;
    if (adjusted && 'refused' in done && done.refused[0]!.code === 'credit_adjusted') {
      byHand.push(taken);
      return reach(`${label} held by a credit`);
    }
    assert.deepEqual(done, { id }, `taking back ${what}`);
    back();
    reach(`${label} taken back`);
  };

  const creditBill = async (step: Extract<Step, { kind: 'billcredit' }>) => {
    const entered = bills.filter(({ unbooked, currency }) => !unbooked && currency === 'NZD');
    const paid = entered.filter((bill) => bill.paid > 0n);
    const among = paid.length && step.of % 3 ? paid : entered;
    if (!among.length) return;
    const bill = among[step.of % among.length]!;
    const index = step.line % bill.lines.length;
    const line = bill.lines[index]!;
    const room = () => line.net + line.tax - line.credited;
    const left = room();
    const gross = amountOf(left, step.amount);
    const note = {
      id: randomUUID(),
      number: `SCN-${++sequence}`,
      date: dayFrom(bill.day, step.day),
      reason: 'agreed',
      lines: [{ line: index + 1, gross: String(gross) }],
    };
    const add = async (when: Late) => {
      const given = await addCredit(server, tenant, 'bill', bill.id, note, { by: actor, now, ...when });
      return typeof given === 'object' ? given : { said: given };
    };
    let given = await add({ lockedThrough: closed || undefined });
    if ('refused' in given && given.refused[0]!.code === 'period_locked') {
      assert.ok(note.date <= closed, `${note.number} is in a closed period`);
      given = await add(late());
      reach('first open day');
    }
    const answer = 'said' in given ? given.said : given.refused[0]!.code;
    const why = `${answer} for a credit of ${gross} with ${left} left on ${bill.number}, ${owing(bill)} owing`;
    if (answer !== 'saved') {
      assert.equal(answer, gross > left ? 'credit_amount' : owing(bill) <= gross ? 'not-built' : 'saved', why);
      return reach(`bill credit ${answer}`);
    }
    assert.ok(gross <= left, why);
    const take = () => {
      line.credited += gross;
      line.credits += 1n;
      bill.credits.push({ day: note.date, gross });
      if (!bill.creditedOn || note.date > bill.creditedOn) bill.creditedOn = note.date;
      reach('bill credited');
    };
    if (!step.refused) return take();
    refuse({
      what: 'credit note',
      key: `acc:credit/${note.id.replaceAll('-', '')}/1`,
      day: note.date,
      stops: () => (gross > room() ? 'credit_amount' : undefined),
      book: (posting, when) => bookCreditAgain(server, 'bill', { tenant, posting, user, now, late: when }),
      take,
    });
  };

  const setOffBills = async (step: Extract<Step, { kind: 'setoff' }>) => {
    const entered = bills.filter(({ unbooked, currency }) => !unbooked && currency === 'NZD');
    const inCredit = entered.filter((bill) => owing(bill) < 0n);
    const sources = inCredit.length && step.of % 5 ? inCredit : entered;
    if (!sources.length) return;
    const from = sources[step.of % sources.length]!;
    const others = entered.filter((bill) => bill !== from && bill.contact === from.contact);
    const unpaid = others.filter((bill) => owing(bill) > 0n);
    const targets = unpaid.length && step.to % 5 ? unpaid : others;
    if (!targets.length) return;
    const bill = targets[step.to % targets.length]!;
    const [spare, due] = [-owing(from), owing(bill)];
    const most = spare < due ? spare : due;
    const amount = amountOf(most, step.amount);
    const day = dayFrom([from.day, bill.day, from.creditedOn ?? from.day].sort().at(-1)!, step.day);
    const asked = { id: randomUUID(), date: day, from: from.id, amount: String(amount) };
    const what = `set off ${amount} on ${day} from ${from.number}, ${spare} spare, against ${bill.number}, ${due} due`;
    const send = async (when: Late) => (await setOff(server, null, tenant, bill.id, asked, { by: actor, now, maxAgeDays: 4, ...when }))!;
    const expected = spare <= 0n ? 'not_owed' : due <= 0n ? 'paid_already' : amount > most ? 'outstanding' : 'saved';
    const entry = day > closed ? day : open();
    const saved = expected === 'saved' ? await onOpenDay(day, send, what) : await send({ lockedThrough: closed || undefined });
    const answered = 'id' in saved ? 'saved' : saved.refused[0]!.code;
    assert.equal(answered, expected, what);
    reach(`set off ${expected}`);
    if (expected !== 'saved') return;
    const key = `acc:set-off/${bill.id}/${++bill.setOffs}`;
    if (step.refused) {
      refusing.add(key);
      byItsPage.push({ key, what: 'set off' });
      return reach('set off refused');
    }
    from.paid -= amount;
    bill.paid += amount;
    const unstand = standingPayment(bill);
    const back = () => {
      unstand();
      from.paid += amount;
      bill.paid -= amount;
    };
    byHand.push({ id: asked.id, document: bill.id, day: entry, label: 'set off', what, undo: undoOtherPayment, bills: [from, bill], creditsThen: credited(from) + credited(bill), back });
  };

  const payOut = async (step: Extract<Step, { kind: 'payout' }>) => {
    const payout = payoutFrom(carriedIn(step.currency), step);
    if (!payout) return;
    const { currency, taken, received, fee } = payout;
    const description = `Payout ${++sequence}`;
    const line = await bankLine(lastDay, received, description);
    const part = {
      account: gateways[currency],
      amount: decimal(received),
      currency,
      taken: decimal(taken),
      ...(fee && { fee: decimal(fee), feeAccount: codes.fees, tax: 'outside' }),
    };
    const saved = await saveCoding(server, tenant, line, [part], { by: actor, now, maxAgeDays: 4 });
    if (invoices.some((invoice) => invoice.unbooked && invoice.currency === currency && invoice.paid)) {
      assert.equal('refused' in saved && saved.refused[0]!.code, 'unsettled', `${description} waits for the sales not booked`);
      reach('unsettled');
      return;
    }
    assert.ok('id' in saved, `${description}: ${JSON.stringify(saved)}`);
    payouts.push(payout);
    reach('paid out');
  };

  const post = async (step: Extract<Step, { kind: 'journal' }>) => {
    const amount = BigInt(step.amount);
    const journal = {
      id: randomUUID(),
      date: dayFrom(firstDay, step.day),
      reason: 'made up',
      lines: [
        { account: codes.costs, side: 'debit' as const, amount: decimal(amount), tax: 'outside' },
        { account: codes.fees, side: 'credit' as const, amount: decimal(amount), tax: 'outside' },
      ],
    };
    const booked = await onOpenDay(journal.date, (when) => bookJournal(server, { tenant, by: actor, journal, now, save: true, late: when }), 'a journal');
    assert.ok('posting' in booked, `a journal of ${amount}: ${'refused' in booked && booked.refused[0]!.code}`);
    const take = () => void (journalled += amount);
    if (!step.refused) return take();
    refuse({
      what: 'journal',
      key: journalKey(journal.id),
      day: journal.date,
      stops: () => undefined,
      book: (posting, when) => bookJournalAgain(server, { tenant, posting, user, now, late: when }),
      take,
    });
  };

  const dealWith = async ({ of, dealt, twice, refused }: Extract<Step, { kind: 'again' }>) => {
    const note = 'entered by hand';
    const mark = (posting: string) => markDealt(server, { tenant, posting, note, user, now });
    if (twice) {
      if (!settled.length) return;
      const done = settled[of % settled.length]!;
      const again = await done.book(done.posting, late());
      if (!done.dealt) assert.equal(again, 'booked', 'a line booked again is not booked twice');
      else assert.equal(typeof again === 'object' && again.refused[0]!.code, 'dealt_already', 'a line dealt with is not booked');
      return reach('settled twice');
    }
    const refusedAt = async (key: string) => {
      const [found] = await inTenant("SELECT id AS posting FROM postings WHERE external_id = $1 AND state = 'refused' ORDER BY created_at DESC, id DESC LIMIT 1", [key]);
      return found.posting as string;
    };
    if (dealt && byItsPage.length) {
      const [{ key, what }] = byItsPage.splice(of % byItsPage.length, 1) as [(typeof byItsPage)[number]];
      assert.equal(await mark(await refusedAt(key)), 'dealt', `${what} marked as dealt with`);
      return reach(`${what} dealt with`);
    }
    if (!stopped.length) return;
    const at = of % stopped.length;
    const item = stopped[at]!;
    const posting = await refusedAt(item.key);
    if (dealt && item.what === 'payment' && !item.stops()) {
      const kept = await mark(posting);
      assert.equal(typeof kept === 'object' && kept.refused[0]!.code, 'still_owed', 'a payment still owed stays on the list');
      return reach('still_owed');
    }
    if (dealt) {
      assert.equal(await mark(posting), 'dealt', `${item.what} marked as dealt with`);
      stopped.splice(at, 1);
      settled.push({ posting, book: item.book, dealt: true });
      return reach(`${item.what} dealt with`);
    }
    const run = async (when: Late) => {
      const done = await item.book(posting, when);
      return typeof done === 'object' ? done : { said: done };
    };
    const expected = item.stops();
    const given = expected ? await run(late()) : await onOpenDay(item.day, run, `${item.what} booked again`);
    const answer = 'said' in given ? given.said : given.refused[0]!.code;
    assert.equal(answer, expected ?? 'booked', `the ${item.what} booked again`);
    if (expected) return reach(expected);
    settled.push({ posting, book: item.book });
    const [next] = await inTenant(
      `SELECT p.external_id AS key FROM refused_dealt r
       JOIN postings p ON p.tenant_id = r.tenant_id AND p.id = r.again_posting_id WHERE r.posting_id = $1`,
      [posting],
    );
    reach(`${item.what} booked again`);
    if (refused) {
      item.key = next.key;
      refusing.add(item.key);
      return;
    }
    stopped.splice(at, 1);
    item.take();
  };

  const apply = async (step: Step) => {
    if (step.kind === 'invoice') {
      const made = invoices.length + 1;
      const day = dayFrom(step.old ? firstDay : open(), step.day);
      const invoice: Kept = {
        id: `i${made}`,
        number: `INV-${made}`,
        contact: step.contact,
        day,
        currency: step.currency ?? 'NZD',
        supplied: day,
        lines: step.nets.map((net) => ({ net: BigInt(net), tax: gstOn(BigInt(net)), credited: 0n, credits: 0n, creditedHome: 0n })),
        paid: 0n,
        received: 0n,
        unbooked: false,
        paidDays: [],
        credits: [],
        accepted: [],
        sent: [],
      };
      invoices.push(invoice);
      if (day <= closed) {
        invoice.unbooked = invoice.late = true;
        reach('held late');
        return deliver(invoice, request(invoice, []), 'HELD PERIOD_CLOSED');
      }
      if (step.refused) refuseSale(invoice);
      if (step.paid) await pay(invoice, step.paid);
      if (!step.paid || invoice.sent[0]!.answer !== 'ACCEPTED') await deliver(invoice, request(invoice, []), 'ACCEPTED');
      return;
    }
    if (step.kind === 'payout') return payOut(step);
    if (step.kind === 'bill') return approve(step);
    if (step.kind === 'settle') return settle(step);
    if (step.kind === 'own') return payOwn(step);
    if (step.kind === 'takeback') return takeBack(step);
    if (step.kind === 'deposit') return takeDeposit(step);
    if (step.kind === 'typed') return typeInvoice(step);
    if (step.kind === 'use') return useDeposit(step);
    if (step.kind === 'billcredit') return creditBill(step);
    if (step.kind === 'setoff') return setOffBills(step);
    if (step.kind === 'close') return close(step);
    if (step.kind === 'file') return fileNext();
    if (step.kind === 'journal') return post(step);
    if (step.kind === 'money') return takeMoney(step);
    if (step.kind === 'move') return move(step);
    if (step.kind === 'undo') return undoLine(step);
    if (step.kind === 'again') return dealWith(step);
    if (!invoices.length) return;
    if (step.kind === 'refund') return refund(step);
    if (step.kind === 'release') return release(step);
    if (step.kind === 'leave') return leave(step);
    if (step.kind === 'return') return takeAfterAll(step);
    const invoice = invoices[step.of % invoices.length]!;
    if (invoice.typed && (step.kind === 'pay' || step.kind === 'repeat' || step.kind === 'late')) return;
    if (step.kind === 'pay') return invoice.late ? undefined : pay(invoice, step.payments, step.old, step.refused);
    if (step.kind === 'repeat' || step.kind === 'late') {
      const at = step.kind === 'repeat' ? invoice.sent.length - 1 : step.which % invoice.sent.length;
      const { request: asked, answer, dismissed } = invoice.sent[at]!;
      const newest = invoice.sent.every(({ request }) => request.sent_at <= asked.sent_at);
      const expected = !newest ? 'STALE' : dismissed || answer === 'ACCEPTED' ? 'UNCHANGED' : answer;
      assert.equal(await send(asked), expected, `${step.kind} of ${invoice.number}`);
      return;
    }
    if (invoice.unbooked) return;
    const index = step.line % invoice.lines.length;
    const line = invoice.lines[index]!;
    const left = line.net + line.tax - line.credited;
    const asked = amountOf(left, step.amount);
    const abroad = invoice.currency !== 'NZD';
    if (abroad && asked <= left && owing(invoice) <= 0n) return;
    const gross = abroad && asked <= left && asked > owing(invoice) ? owing(invoice) : asked;
    const note = {
      id: randomUUID(),
      number: `CN-${++sequence}`,
      date: dayFrom(invoice.day, step.day),
      reason: 'agreed',
      lines: [{ line: index + 1, gross: String(gross) }],
    };
    const credited = await documentOf(invoice);
    const add = async (when: Late) => {
      const given = await addCredit(server, tenant, 'invoice', credited, note, { by: actor, now, ...when });
      return typeof given === 'object' ? given : { said: given };
    };
    const given = gross > left ? await add({ lockedThrough: closed }) : await onOpenDay(note.date, add, note.number);
    const answer = 'said' in given ? given.said : given;
    if (answer === 'saved') {
      assert.ok(gross <= left, `a credit of ${gross} fits in the ${left} left on ${invoice.number}`);
      const valued = async () => {
        const home = await creditHome(note.number);
        if (home === undefined) return;
        const lineAtHome = atHome({ ...invoice, lines: invoice.lines.map((each) => ({ ...each, credits: 0n })) }).lines[index]!;
        const share = partOf(lineAtHome.net + lineAtHome.tax - line.creditedHome, gross, line.net + line.tax - line.credited);
        assert.ok(home >= share - 1n && home <= share + 1n, `the NZD value of ${note.number} on ${invoice.number} is ${home}, not ${share}`);
        return home;
      };
      let home = abroad ? (await valued())! : gross;
      if (abroad) reach('foreign credit');
      let taken = false;
      const take = () => {
        taken = true;
        const clears = abroad && owing(invoice) === gross;
        if (abroad) invoice.released = released(invoice);
        if (clears) assert.equal(home, homeLeft(invoice) - invoice.released!, `${note.number} takes all that is left of ${invoice.number}`);
        line.credited += gross;
        line.credits += 1n;
        line.creditedHome += home;
        invoice.credits.push({ day: note.date, gross });
      };
      if (!step.refused) return take();
      refuse({
        what: 'credit note',
        key: `acc:credit/${note.id.replaceAll('-', '')}/1`,
        day: note.date,
        stops: () => (gross > line.net + line.tax - line.credited ? 'credit_amount' : undefined),
        book: async (posting, when) => {
          const done = await bookCreditAgain(server, 'invoice', { tenant, posting, user, now, late: when });
          if (done === 'booked' && abroad && !taken) {
            home = (await valued()) ?? home;
            reach('foreign credit booked again');
          }
          return done;
        },
        take,
      });
      return;
    }
    const code = typeof answer === 'object' ? answer.refused[0]!.code : String(answer);
    const why = `${code} for a credit of ${gross} with ${left} left on ${invoice.number}, ${owing(invoice)} owing`;
    const leavesNothingOwed = gross === owing(invoice) && invoice.paid > 0n;
    assert.ok(gross > left ? code === 'credit_amount' : code === 'not-built' && abroad && leavesNothingOwed, why);
    reach(code);
  };

  const refuseSale = (invoice: Kept) => {
    refusing.add(keyOf('inv', invoice.id));
    invoice.unbooked = true;
  };

  const heldList = async () => (await listHeld(server, tenant, { limit: 1_000_000 })).invoices;

  const heldItem = async ({ id, number }: Kept, held?: Awaited<ReturnType<typeof heldList>>) => {
    const item = (held ?? (await heldList())).find(({ invoiceId }) => invoiceId === id);
    assert.ok(item, `${number} is held while its sale is not booked`);
    return item;
  };

  const release = async ({ of, refused }: Extract<Step, { kind: 'release' }>) => {
    const waiting = invoices.filter(({ unbooked, out }) => unbooked && !out);
    if (!waiting.length) return;
    const invoice = waiting[of % waiting.length]!;
    const item = await takenItem(invoice);
    if (!invoice.late) assert.equal(item.dismissable, false, `${invoice.number} can only be booked`);
    const done = await releaseHeld(server, tenant, invoice.id, item.content, 'the cause is gone', by, 4, late());
    assert.equal('refused' in done ? done.refused[0]!.code : done.outcome, invoice.late ? 'ACCEPTED' : 'UNCHANGED', `release of ${invoice.number}`);
    if (invoice.late) invoice.sent[0]!.answer = 'ACCEPTED';
    invoice.late = false;
    if (refused) refuseSale(invoice);
    else invoice.unbooked = false;
  };

  const takenItem = async (invoice: Kept) => {
    const item = await heldItem(invoice);
    if (!item.dismissable || invoice.late) return item;
    assert.equal(await dismissHeld(server, tenant, invoice.id, item.content, 'not this copy', by), true);
    invoice.sent.findLast(({ answer }) => answer.startsWith('HELD'))!.dismissed = true;
    await book();
    return heldItem(invoice);
  };

  const leave = async ({ of }: Extract<Step, { kind: 'leave' }>) => {
    const waiting = invoices.filter(({ unbooked, late, out }) => unbooked && !late && !out);
    if (!waiting.length) return;
    const invoice = waiting[of % waiting.length]!;
    const { content } = await takenItem(invoice);
    const done = await leaveOutHeld(server, tenant, invoice.id, content, 'never a sale', by);
    if (invoice.accepted.length) {
      assert.equal(done !== true && done.refused[0]!.code, 'recorded', `${invoice.number} has a payment: it is not left out`);
      return reach('leave recorded');
    }
    assert.equal(done, true, `${invoice.number} is left out`);
    invoice.out = true;
    reach('left out');
  };

  const takeAfterAll = async ({ of, refused }: Extract<Step, { kind: 'return' }>) => {
    const gone = invoices.filter(({ out }) => out);
    if (!gone.length) return;
    const invoice = gone[of % gone.length]!;
    if (!invoice.back) {
      await pay(invoice, [{ day: of, amount: { size: (['all', 'part', 'over'] as const)[of % 3]!, hundredths: 1 + (of % 99) } }]);
      await book();
    }
    const back = invoice.back!;
    const amount = sumOf(back, (one) => BigInt(one.amount!.amount));
    const expected = paymentAnswer(invoice, 0n, amount);
    const { content } = await heldItem(invoice);
    const done = await releaseHeld(server, tenant, invoice.id, content, 'it was a sale', by, 4, late());
    const answer = 'refused' in done ? done.refused[0]!.code : done.outcome === 'HELD' ? `HELD ${done.reason}` : done.outcome;
    assert.equal(answer, expected, `${invoice.number} booked after all`);
    invoice.out = false;
    invoice.back = undefined;
    invoice.sent.at(-1)!.answer = expected;
    if (expected === 'ACCEPTED') {
      invoice.accepted = back;
      paidBy(invoice, back);
    }
    if (refused) refuseSale(invoice);
    else invoice.unbooked = false;
    reach(expected === 'ACCEPTED' ? 'booked after all' : 'booked after all, payment held');
  };

  const trialBalance = (day: string) => ledger.getTrialBalance(tenant, 'ledger', day);
  const shut: { day: string; rows: unknown }[] = [];

  const close = async (step: Extract<Step, { kind: 'close' }>) => {
    const day = dayFrom(open(), step.day % 40);
    if (day >= lastDay) return;
    const done = await closeBooks(server, tenant, { through: day, user, now });
    if (paymentsWait(day)) {
      assert.equal('refused' in done && done.refused[0]!.code, 'close_pending', `closing up to ${day} waits for the payment of a sale not booked`);
      reach('close waits');
      return;
    }
    assert.deepEqual(done, { closedThrough: day });
    closed = day;
    shut.push({ day, rows: (await trialBalance(day)).rows });
    reach('closed');
  };

  const documentOf = async (invoice: Kept) => {
    const [found] = await inTenant("SELECT id FROM documents WHERE kind = 'invoice' AND number = $1", [invoice.number]);
    return found.id as string;
  };

  const appendEntry: typeof ledger.appendEntry = async (asked, id, entry) => {
    if (refusing.has(entry.external_id)) throw ledgerAnswer(status.INVALID_ARGUMENT);
    return ledger.appendEntry(asked, id, entry);
  };

  const book = async () => {
    const delivery = {
      tenant,
      store: postingStore(server, tenant),
      ledger: () => ({ ...ledger, appendEntry, getEntry: async () => assert.fail('nothing is read back') }),
      clock: patient,
    };
    const answered = [];
    for (let sent = await deliverPending(delivery); sent.length; sent = await deliverPending(delivery)) {
      assert.ok(sent.every(({ state }) => state !== 'pending'), 'the ledger answered every posting');
      answered.push(...sent.filter(({ state }) => state !== 'booked').map(({ key, state }) => `${state} ${key}`));
    }
    assert.deepEqual(answered.sort(), [...refusing].map((key) => `refused ${key}`).sort(), 'what the ledger refused');
    refusing.clear();
  };

  const waitingKeys = () => [
    ...invoices.filter(({ unbooked, late, out }) => unbooked && !late && !out).map(({ id }) => keyOf('inv', id)),
    ...bills.filter(({ unbooked }) => unbooked).map(({ id }) => billKey(id)),
    ...stopped.map(({ key }) => key),
    ...byItsPage.map(({ key }) => key),
  ];

  const checkRefused = async () => {
    const waiting = waitingKeys();
    const listed = await server.withTenant(tenant, (client) => listRefused(client, tenant));
    assert.equal(listed.total, waiting.length, `refused lines listed: ${listed.bookings.map(({ key, what, action }) => `${key} ${what}. ${action}`).join('; ')}`);
    assert.deepEqual(listed.bookings.filter(({ key }) => !waiting.includes(key)).map(({ key, what }) => `${key} ${what}`), [], 'refused lines that are settled');
  };

  const paymentsWait = (day: string) => invoices.some(({ unbooked, accepted }) => unbooked && accepted.some(({ date }) => date <= day));

  const periodEnds = ['2026-04-30', '2026-05-31', '2026-06-30'];
  let filed = 0;

  const fileNext = async () => {
    const end = periodEnds[filed];
    if (!end) return;
    const [refusals] = await inTenant(
      `SELECT count(*) FILTER (WHERE external_id = ANY($1))::int AS open, count(*) FILTER (WHERE external_id <> ALL($1))::int AS settled
       FROM (SELECT DISTINCT ON (external_id) external_id, state, posting_date FROM postings ORDER BY external_id, created_at DESC) latest
       WHERE state = 'refused' AND posting_date <= $2`,
      [waitingKeys(), end],
    );
    const done = await markExternal(server, tenant, end, { by: { operator: 'test' }, now });
    if (refusals.open || paymentsWait(end)) {
      assert.equal('refused' in done && done.refused[0]!.code, 'unsettled', `the period to ${end} waits for what is not booked`);
      return reach('filing waits');
    }
    assert.ok(!('refused' in done), `the period to ${end} is recorded: ${JSON.stringify(done)}`);
    filed++;
    for (const document of [...invoices, ...bills]) {
      if (!document.unbooked && suppliedFrom(document) <= end) document.countedOn = suppliedFrom(document);
    }
    reach(refusals.settled ? 'filed past settled refusals' : 'filed');
  };

  const checkDates = async () => {
    const counted = await inTenant(`SELECT c.number, ${countedOn}::text AS date,
        sum(d.home_tax * CASE WHEN d.kind = 'adjustment' AND c.kind = 'bill' THEN -1 ELSE 1 END)::text AS tax
      FROM documents c
      JOIN tax_rows t ON t.tenant_id = c.tenant_id AND t.document_id = c.id
      JOIN tax_dues d ON d.tenant_id = t.tenant_id AND d.tax_row_id = t.id
      JOIN postings p ON p.tenant_id = d.tenant_id AND p.id = d.posting_id AND p.state = 'booked'
      LEFT JOIN return_items i ON i.tenant_id = d.tenant_id AND i.due_id = d.id AND i.released_at IS NULL
      ${supplyJoins}
      GROUP BY c.number, 2`);
    for (const document of [...invoices, ...bills]) {
      const wanted = datedRanges(document);
      const given = new Map(counted.filter(({ number }) => number === document.number).map(({ date, tax }) => [date as string, BigInt(tax)]));
      for (const day of new Set([...wanted.keys(), ...given.keys()])) {
        const [tax, { tax: wants, off }] = [given.get(day) ?? 0n, wanted.get(day) ?? { tax: 0n, off: 0n }];
        assert.ok(tax >= wants - off && tax <= wants + off, `the GST of ${document.number} counted on ${day} is ${tax}, not ${wants} within ${off}`);
      }
      if (!document.unbooked && suppliedFrom(document) < document.day) reach(`${document.number.startsWith('B-') ? 'bill' : 'invoice'} paid before its date`);
    }
  };

  const signsSeen = new Set<string>();

  const checkSigns = async () => {
    const dues = await inTenant(`SELECT d.posting_id || ' ' || d.tax_row_id AS key, c.number,
        d.tax::numeric * d.gross < 0 AS against, d.paid <> l.gross - ${creditedLine('gross', 'l')} AS part
      FROM (
        SELECT d.*, p.reverses_posting_id, sum(d.gross) FILTER (WHERE d.kind <> 'adjustment')
          OVER (PARTITION BY d.tax_row_id ORDER BY p.created_at, i.paid_on, p.external_id) AS paid
        FROM tax_dues d JOIN postings p ON p.tenant_id = d.tenant_id AND p.id = d.posting_id AND p.state = 'booked'
        LEFT JOIN invoice_payments i ON i.tenant_id = p.tenant_id AND i.posting_id = p.id
      ) d
      JOIN tax_rows t ON t.tenant_id = d.tenant_id AND t.id = d.tax_row_id
      JOIN documents c ON c.tenant_id = t.tenant_id AND c.id = t.document_id
      JOIN document_lines l ON l.tenant_id = t.tenant_id AND l.document_id = t.document_id AND l.position = t.position
      WHERE d.kind = 'ordinary' AND d.reverses_posting_id IS NULL AND d.gross <> 0 AND d.tax <> 0`);
    const parts = dues.filter(({ key, part }) => part && !signsSeen.has(key as string));
    dues.forEach(({ key }) => signsSeen.add(key as string));
    assert.deepEqual(parts.filter(({ against }) => against), [], 'a part payment claims GST of its own sign');
    if (parts.length) reach('part payment GST signed');
  };

  const check = async () => {
    await checkRefused();
    await checkSigns();
    for (const { day, rows } of shut) assert.deepEqual((await trialBalance(day)).rows, rows, `the figures up to the closed ${day} stay as they are`);
    for (const { external_id, lines } of ledger.entriesOf('ledger')) {
      const off = new Map<string, bigint>();
      for (const { currency, side, amount } of lines) {
        off.set(currency, (off.get(currency) ?? 0n) + (side === 'SIDE_DEBIT' ? 1n : -1n) * BigInt(amount));
      }
      assert.deepEqual([...off.values()].filter((left) => left !== 0n), [], `${external_id} balances`);
    }

    const trial = await ledger.getTrialBalance(tenant, 'ledger', '2027-01-01');
    const held = await inTenant(`SELECT a.code, a.ledger_account_id AS account, l.currency,
        coalesce(sum(CASE l.side WHEN 'debit' THEN l.amount ELSE -l.amount END), 0)::text AS balance
      FROM accounts a
      JOIN posting_lines l ON l.tenant_id = a.tenant_id AND l.account_id = a.id
      JOIN postings p ON p.tenant_id = l.tenant_id AND p.id = l.posting_id AND p.state = 'booked'
      GROUP BY a.code, a.ledger_account_id, l.currency`);
    const balances = new Map<string, bigint>();
    for (const { code, currency, balance } of held) balances.set(`${code} ${currency}`, BigInt(balance));
    const nonZero = (rows: { account: string; currency: string; balance: bigint }[]) =>
      rows.filter(({ balance }) => balance !== 0n).map(({ account, currency, balance }) => `${account} ${currency} ${balance}`).sort();
    assert.deepEqual(
      nonZero(trial.rows.map((row) => ({ account: row.account_id, currency: row.currency, balance: BigInt(row.debits) - BigInt(row.credits) }))),
      nonZero(held.map((row) => ({ ...row, balance: BigInt(row.balance) }))),
      'the ledger holds what was booked',
    );
    const balance = (code: string, currency: Currency = 'NZD') => balances.get(`${code} ${currency}`) ?? 0n;

    const booked = invoices.filter(({ unbooked }) => !unbooked);
    const sum = (of: (invoice: Kept) => bigint) => sumOf(booked, of);
    const onHold = booked.length < invoices.length ? await heldList() : [];
    for (const invoice of invoices) {
      if (!invoice.unbooked) continue;
      if (!invoice.out || invoice.back) await heldItem(invoice, onHold);
      else assert.ok(!onHold.some(({ invoiceId }) => invoiceId === invoice.id), `${invoice.number} was left out and is not held`);
    }
    const entered = bills.filter(({ unbooked }) => !unbooked);
    const billed = (of: (bill: Invoice) => bigint, only: Currency) => sumOf(entered.filter(({ currency }) => currency === only), of);
    const billedAbroad = (of: (bill: Invoice) => bigint) => sumOf(entered.filter(({ currency }) => currency !== 'NZD'), of);
    const paidOut = (of: (payout: Payout) => bigint, only?: Currency) =>
      sumOf(payouts.filter(({ currency }) => !only || currency === only), of);
    const kept = deposits.filter(({ gone }) => !gone);
    const heldUsed = sumOf(deposits, ({ used }) => used);
    const heldTax = sumOf(kept, ({ tax, taxBack }) => tax - taxBack);
    assert.equal(-balance(codes.held), sumOf(kept, ({ amount, used }) => amount - used), 'the money held account');
    for (const currency of currencies) {
      const taken = paidOut((payout) => payout.taken, currency);
      const owed = sum((invoice) => (invoice.currency === currency ? owing(invoice) : 0n));
      const paid = sum((invoice) => (invoice.currency === currency ? invoice.paid : 0n));
      assert.equal(balance(codes.receivable, currency), owed, `the receivable account in ${currency}`);
      assert.equal(balance(gateways[currency], currency), paid - taken - (currency === 'NZD' ? heldUsed : 0n), `the gateway account in ${currency}`);
      const due = billed(owing, currency);
      if (currency !== 'NZD') assert.equal(-balance(codes.payable, currency), due, `the payable account in ${currency}`);
      if (currency === 'NZD') continue;
      assert.equal(balance(codes.clearing, currency), taken - owed - paid + due, `the clearing account in ${currency}`);
      const [moved] = await inTenant(
        `SELECT coalesce(sum(m.foreign_amount), 0)::text AS foreign, coalesce(sum(m.home_amount), 0)::text AS home
         FROM money_movements m JOIN postings p ON p.tenant_id = m.tenant_id AND p.id = m.posting_id AND p.state = 'booked'
         WHERE m.currency = $1`,
        [currency],
      );
      const carried = carriedIn(currency);
      assert.deepEqual([BigInt(moved.foreign), BigInt(moved.home)], [carried.foreign, carried.home], `what is carried in ${currency}`);
    }
    const abroad = (of: (invoice: Kept) => bigint) => sum((invoice) => (invoice.currency === 'NZD' ? 0n : of(invoice)));
    const carried = abroad((invoice) => homeLeft(invoice) - released(invoice));
    const out = paidOut((payout) => payout.value);
    const owedAbroad = billedAbroad((bill) => homeOf(total(bill), bill.currency, bill.supplied) - released(bill));
    assert.equal(balance(codes.clearing), carried + abroad(({ received }) => received) - out - owedAbroad, 'the clearing account in NZD');
    const lost = paidOut((payout) => payout.value - payout.received - payout.feeHome);
    const dearer = billedAbroad((bill) => bill.received - released(bill));
    assert.equal(balance(codes.result), abroad((invoice) => released(invoice) - invoice.received) + lost + dearer, 'gains and losses');
    const spent = sumOf(entered, ({ received }) => received);
    assert.equal(-balance(codes.funds), sumOf(bills, ({ own }) => own), 'what was paid with own money');
    const byHandMoney = sumOf([...directly.values()], (amount) => amount);
    assert.equal(balance(codes.bank), paidOut((payout) => payout.received) - spent + byHandMoney + inMoving - onSecond + sumOf(kept, ({ amount }) => amount), 'the first bank account');
    assert.equal(balance(codes.second), onSecond, 'the second bank account');
    assert.equal(-balance(codes.moving), inMoving, 'on its way between the accounts');
    for (const account of [codes.other, codes.sundry]) {
      assert.equal(-balance(account), directly.get(account) ?? 0n, `the money coded to ${account}`);
    }
    assert.equal(-balance(codes.payable), billed(owing, 'NZD'), 'the payable account');
    assert.equal(balance(codes.fees), paidOut((payout) => payout.feeHome) - journalled, 'what the gateways kept');

    const report = await owed(server, ledger, tenant, lastDay);
    assert.ok(!('refused' in report));
    const unbooked = new Set(invoices.filter((invoice) => invoice.unbooked).map(({ number }) => number));
    const all = report.receivable.contacts.flatMap(({ name, documents }) => documents.map((document) => ({ name, ...document })));
    const listed = all
      .filter(({ number }) => !unbooked.has(number))
      .map(({ name, number, owing }) => `${name} ${number} ${owing.currency} ${owing.amount}`);
    const open = booked.filter((invoice) => owing(invoice) !== 0n);
    const wanted = open.map((invoice) => `Customer ${invoice.contact} ${invoice.number} ${invoice.currency} ${owing(invoice)}`);
    assert.deepEqual(listed.sort(), wanted.sort(), 'what customers owe');
    const listedUnbooked = all.filter(({ number }) => unbooked.has(number));
    for (const currency of currencies) {
      const notBooked = sumOf(listedUnbooked, ({ owing }) => (owing.currency === currency ? BigInt(owing.amount) : 0n));
      const reported: string = report.receivable.control.find((row) => row.currency === currency)?.difference.amount ?? '0';
      assert.equal(BigInt(reported), -notBooked, `the ${currency} control differs only by sales that are not booked`);
    }

    const unentered = new Set(bills.filter(({ unbooked }) => unbooked).map(({ number }) => number));
    const owedTo = report.payable.contacts.flatMap(({ name, documents }) => documents.map((document) => ({ name, ...document })));
    const listedBills = owedTo.filter(({ number }) => !unentered.has(number)).map(({ name, number, owing }) => `${name} ${number} ${owing.currency} ${owing.amount}`);
    const openBills = entered.filter((bill) => owing(bill) !== 0n);
    const wantedBills = openBills.map((bill) => `Supplier ${bill.contact} ${bill.number} ${bill.currency} ${owing(bill)}`);
    assert.deepEqual(listedBills.sort(), wantedBills.sort(), 'what suppliers are owed');
    const listedUnentered = owedTo.filter(({ number }) => unentered.has(number));
    for (const currency of currencies) {
      const notEntered = sumOf(listedUnentered, ({ owing }) => (owing.currency === currency ? BigInt(owing.amount) : 0n));
      const reported: bigint = BigInt(report.payable.control.find((row) => row.currency === currency)?.difference.amount ?? '0');
      assert.equal(reported, -notEntered, `the ${currency} payable control differs only by bills not booked`);
    }

    const due = await inTenant(`SELECT c.number, coalesce(sum(coalesce(d.home_tax, d.tax) * CASE WHEN d.kind = 'adjustment' AND c.kind = 'bill' THEN -1 ELSE 1 END), 0)::text AS tax FROM documents c
      JOIN tax_rows t ON t.tenant_id = c.tenant_id AND t.document_id = c.id
      JOIN tax_dues d ON d.tenant_id = t.tenant_id AND d.tax_row_id = t.id
      WHERE NOT EXISTS (SELECT FROM postings p WHERE p.tenant_id = d.tenant_id AND p.id = d.posting_id AND p.state = 'refused')
      GROUP BY c.number`);
    const waiting = await server.withTenant(tenant, (client) => unpaidTax(client, tenant, lastDay));
    let allDue = 0n;
    let allWaiting = 0n;
    for (const invoice of invoices) {
      const fallen = BigInt(due.find(({ number }) => number === invoice.number)?.tax ?? 0);
      const pending = waiting.find(({ number }) => number === invoice.number)?.tax ?? 0n;
      const near = (given: bigint, { tax, off }: { tax: bigint; off: bigint }, what: string) =>
        assert.ok(given >= tax - off && given <= tax + off, `${what} of ${invoice.number} is ${given}, not ${tax} within ${off}`);
      const home = atHome(invoice);
      const wanted = basis === 'payments' ? dueRange(home) : invoice.unbooked ? { tax: 0n, off: 0n } : taxRange(home);
      near(fallen, { tax: wanted.tax, off: wanted.off + (invoice.takenBack ?? 0n) }, 'the GST due');
      if (invoice.unbooked) continue;
      near(fallen + pending, taxRange(home), 'the GST');
      allDue += fallen;
      allWaiting += pending;
    }
    let claimed = 0n;
    let unclaimed = 0n;
    let claimedAtHome = 0n;
    for (const bill of bills) {
      const fallen = BigInt(due.find(({ number }) => number === bill.number)?.tax ?? 0);
      const pending = -(waiting.find(({ number }) => number === bill.number)?.tax ?? 0n);
      const near = (given: bigint, { tax, off }: { tax: bigint; off: bigint }, what: string) =>
        assert.ok(given >= tax - off && given <= tax + off, `${what} of ${bill.number} is ${given}, not ${tax} within ${off}`);
      const home = atHome(bill);
      const onPayments = billDueRange(bill);
      const left = owing(bill) > 0n ? bill.centsLeft : 0n;
      if (basis === 'payments' && left && (fallen < onPayments.tax - onPayments.off || fallen > onPayments.tax + onPayments.off)) reach('cent left by an undo');
      near(fallen, basis === 'payments' ? { tax: onPayments.tax, off: onPayments.off + left } : bill.unbooked ? { tax: 0n, off: 0n } : taxRange(home), 'the GST claimed');
      if (bill.unbooked) continue;
      near(fallen + pending, taxRange(home), 'the GST of the bill');
      claimed += fallen;
      unclaimed += pending;
      if (bill.currency === 'NZD') claimedAtHome += fallen + pending;
    }
    if (basis === 'invoice') await checkDates();
    assert.equal(-balance(codes.tax), allDue - claimed + heldTax, 'the GST account');
    assert.equal(-balance(codes.pending), allWaiting - unclaimed - heldTax, 'the unpaid GST account');
    const abroadNet = sumOf(entered.filter(({ currency }) => currency !== 'NZD'), (bill) => sumOf(atHome({ ...bill, paid: 0n }).lines, ({ net }) => net));
    assert.equal(balance(codes.costs), abroadNet + billed((bill) => total(bill) - credited(bill), 'NZD') - claimedAtHome + journalled, 'the cost account');
    const gross = sum(homeLeft);
    assert.equal(-balance(codes.sales), gross - allDue - allWaiting, 'the sales account');
  };

  const bankMoves: ReadonlySet<Step['kind']> = new Set(['payout', 'settle', 'money', 'move', 'undo', 'deposit']);

  const reads = {
    ...ledger,
    getBalance: async (asked: string, ledgerId: string, account: string, date: string) => {
      const { rows } = await ledger.getTrialBalance(asked, ledgerId, date);
      return { totals: rows.filter((row) => row.account_id === account), locked_through: '', final: false };
    },
  };

  const checkCash = async () => {
    const report = await cashMonths(server, reads, tenant, { range: null, now });
    assert.ok(!('refused' in report), JSON.stringify(report));
    const accounts = await inTenant('SELECT ledger_account_id AS id FROM accounts WHERE code = ANY($1)', [[codes.bank, codes.second]]);
    const moving = await inTenant('SELECT ledger_account_id AS id FROM accounts WHERE code = $1', [codes.moving]);
    checkCashMonths(report, ledger.entriesOf('ledger'), new Set(accounts.map(({ id }) => id)), moving[0]?.id);
    if (report.between.some(({ amount }) => amount !== '0')) reach('month with money on its way');
  };

  for (const [done, step] of steps.entries()) {
    try {
      await apply(step);
      await book();
      await check();
      if (bankMoves.has(step.kind) || done === steps.length - 1) await checkCash();
    } catch (error) {
      (error as Error).message = `step ${done + 1}: ${(error as Error).message}`;
      throw error;
    }
  }
}

export async function shortest(server: Database, steps: Step[], basis?: Basis) {
  const failure = (given: Step[]) => keep(server, given, new Map(), basis).then(() => undefined, (error: Error) => error);
  let kept = steps;
  let error = await failure(kept);
  if (!error) return undefined;
  for (let size = Math.ceil(kept.length / 2); size >= 1; size = size > 1 ? Math.ceil(size / 2) : 0) {
    for (let start = 0; start < kept.length; ) {
      const fewer = [...kept.slice(0, start), ...kept.slice(start + size)];
      const still = await failure(fewer);
      if (still) [kept, error] = [fewer, still];
      else start += size;
    }
  }
  return { steps: kept, error };
}
