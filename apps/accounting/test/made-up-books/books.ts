import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { status } from '@grpc/grpc-js';
import { servedMethods } from '../../../../libs/platform-target/src/method-table.ts';
import { Database } from '../../src/database/database.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';
import { addCredit } from '../../src/documents/credits.ts';
import { keyOf } from '../../src/invoices/booking.ts';
import type { DeliveryRequest } from '../../src/invoices/delivery.ts';
import { dismissHeld, listHeld, releaseHeld } from '../../src/invoices/held.ts';
import { invoiceMethods, invoiceService } from '../../src/invoices/service.ts';
import { patient } from '../../src/outbox/attempt.ts';
import { deliverPending } from '../../src/outbox/deliver.ts';
import { postingStore } from '../../src/outbox/store.ts';
import { owed } from '../../src/reports/owed.ts';
import { unpaidTax } from '../../src/tax/account-check.ts';
import { setTax } from '../../src/tax/settings.ts';
import { memoryLedger } from '../memory-ledger.ts';
import { answer as ledgerAnswer } from '../outbox.ts';
import { amountOf, credited, dayFrom, dueRange, gstOn, owing, paidOn, paymentAnswer, taxRange, total, type Invoice } from './expected.ts';
import { contacts, firstDay, lastDay, type Payment, type Step } from './steps.ts';

const now = new Date(`${lastDay}T00:00:00Z`);
const nzd = (amount: bigint) => ({ amount: String(amount), currency: 'NZD' });
const codes = { receivable: '610', sales: '200', tax: '820', pending: '830', gateway: '620' };

type Sent = { request: DeliveryRequest; answer: string; dismissed?: true };
type Kept = Invoice & { id: string; accepted: DeliveryRequest['payments']; sent: Sent[] };
export type Refusals = Map<string, number>;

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

async function newBooks(server: Database) {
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
    [codes.gateway, 'asset', 'gateway_clearing'],
  ]) {
    await inTenant('INSERT INTO accounts (tenant_id, id, code, name, type, role) VALUES ($1, $2, $3, $3, $4, $5)', [
      tenant,
      ids[code!],
      code,
      type,
      role,
    ]);
  }
  await inTenant(
    `INSERT INTO gateways (tenant_id, gateway, currency, account_id, set_by, set_at)
     VALUES ($1, 'card', 'NZD', $2, 'test', now())`,
    [tenant, ids[codes.gateway]],
  );
  await inTenant("INSERT INTO balance_dates (tenant_id, starts_on, month) VALUES ($1, '1900-01-01', 3)", [tenant]);
  const given = { from: '2025-04-01', basis: 'payments', filingMonths: '2', cycleEndMonth: '3' };
  assert.equal(await setTax(server, tenant, given, { by: 'test', now }), true);
  return { tenant, inTenant };
}

export async function keep(server: Database, steps: Step[], refusals: Refusals = new Map()) {
  const { tenant, inTenant } = await newBooks(server);
  const ledger = memoryLedger();
  const invoices: Kept[] = [];
  const actor = { operator: 'test' };
  let sequence = 0;
  const refusing = new Set<string>();
  const by = { by: 'test', now };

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
      total: nzd(total(invoice)),
      tax_total: nzd(invoice.lines.reduce((sum, { tax }) => sum + tax, 0n)),
      closed: false,
      lines: invoice.lines.map(({ net, tax }) => ({
        description: 'Work',
        net: nzd(net),
        tax: nzd(tax),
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

  const payment = (made: Payment, amount: bigint) =>
    ({ id: `p${++sequence}`, gateway: 'card', date: paidOn(made), amount: nzd(amount), applied_amount: null, fee: null });

  const deliver = async (invoice: Kept, asked: DeliveryRequest, expected: string) => {
    assert.equal(await send(asked), expected, `the answer for ${invoice.number}`);
    invoice.sent.push({ request: asked, answer: expected });
  };

  const pay = async (invoice: Kept, made: Payment[]) => {
    let amount = 0n;
    const added = made.map((one) => {
      const given = amountOf(owing(invoice) - amount, one.amount);
      amount += given;
      return payment(one, given);
    });
    const expected = paymentAnswer(invoice, amount);
    await deliver(invoice, request(invoice, [...invoice.accepted, ...added]), expected);
    if (expected !== 'ACCEPTED') return;
    invoice.accepted = [...invoice.accepted, ...added];
    invoice.paid += amount;
  };

  const apply = async (step: Step) => {
    if (step.kind === 'invoice') {
      const made = invoices.length + 1;
      const invoice: Kept = {
        id: `i${made}`,
        number: `INV-${made}`,
        contact: step.contact,
        day: dayFrom(firstDay, step.day),
        lines: step.nets.map((net) => ({ net: BigInt(net), tax: gstOn(BigInt(net)), credited: 0n, credits: 0n })),
        paid: 0n,
        unbooked: false,
        accepted: [],
        sent: [],
      };
      invoices.push(invoice);
      if (step.refused) refuseSale(invoice);
      if (step.paid) await pay(invoice, step.paid);
      if (!step.paid || invoice.sent[0]!.answer !== 'ACCEPTED') await deliver(invoice, request(invoice, []), 'ACCEPTED');
      return;
    }
    if (!invoices.length) return;
    if (step.kind === 'release') return release(step);
    const invoice = invoices[step.of % invoices.length]!;
    if (step.kind === 'pay') return pay(invoice, step.payments);
    if (step.kind === 'repeat' || step.kind === 'late') {
      const at = step.kind === 'repeat' ? invoice.sent.length - 1 : step.which % invoice.sent.length;
      const { request: asked, answer, dismissed } = invoice.sent[at]!;
      const newest = invoice.sent.every(({ request }) => request.sent_at <= asked.sent_at);
      const expected = dismissed ? answer : !newest ? 'STALE' : answer === 'ACCEPTED' ? 'UNCHANGED' : answer;
      assert.equal(await send(asked), expected, `${step.kind} of ${invoice.number}`);
      return;
    }
    if (invoice.unbooked) return;
    const index = step.line % invoice.lines.length;
    const line = invoice.lines[index]!;
    const left = line.net + line.tax - line.credited;
    const gross = amountOf(left, step.amount);
    const note = {
      id: randomUUID(),
      number: `CN-${++sequence}`,
      date: dayFrom(invoice.day, step.day),
      reason: 'agreed',
      lines: [{ line: index + 1, gross: String(gross) }],
    };
    const answer = await addCredit(server, tenant, 'invoice', await documentOf(invoice), note, { by: actor, now });
    if (answer === 'saved') {
      assert.ok(gross <= left, `a credit of ${gross} fits in the ${left} left on ${invoice.number}`);
      line.credited += gross;
      line.credits += 1n;
      return;
    }
    const code = typeof answer === 'object' ? answer.refused[0]!.code : String(answer);
    const why = `${code} for a credit of ${gross} with ${left} left on ${invoice.number}, ${owing(invoice)} owing`;
    assert.ok(gross > left && code === 'credit_amount', why);
    refusals.set(code, (refusals.get(code) ?? 0) + 1);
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
    const waiting = invoices.filter(({ unbooked }) => unbooked);
    if (!waiting.length) return;
    const invoice = waiting[of % waiting.length]!;
    let item = await heldItem(invoice);
    if (item.dismissable) {
      assert.equal(await dismissHeld(server, tenant, invoice.id, item.content, 'not this copy', by), true);
      invoice.sent.findLast(({ answer }) => answer.startsWith('HELD'))!.dismissed = true;
      await book();
      item = await heldItem(invoice);
    }
    assert.equal(item.dismissable, false, `${invoice.number} can only be booked`);
    const done = await releaseHeld(server, tenant, invoice.id, item.content, 'the cause is gone', by, 4);
    assert.equal('refused' in done ? done.refused[0]!.code : done.outcome, 'UNCHANGED', `release of ${invoice.number}`);
    if (refused) refuseSale(invoice);
    else invoice.unbooked = false;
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
    const stopped = [];
    for (let sent = await deliverPending(delivery); sent.length; sent = await deliverPending(delivery)) {
      assert.ok(sent.every(({ state }) => state !== 'pending'), 'the ledger answered every posting');
      stopped.push(...sent.filter(({ state }) => state !== 'booked').map(({ key, state }) => `${state} ${key}`));
    }
    assert.deepEqual(stopped, [...refusing].map((key) => `refused ${key}`), 'what the ledger refused');
    refusing.clear();
  };

  const check = async () => {
    for (const { external_id, lines } of ledger.entriesOf('ledger')) {
      const off = new Map<string, bigint>();
      for (const { currency, side, amount } of lines) {
        off.set(currency, (off.get(currency) ?? 0n) + (side === 'SIDE_DEBIT' ? 1n : -1n) * BigInt(amount));
      }
      assert.deepEqual([...off.values()].filter((left) => left !== 0n), [], `${external_id} balances`);
    }

    const trial = await ledger.getTrialBalance(tenant, 'ledger', '2027-01-01');
    const held = await inTenant(`SELECT a.code, a.ledger_account_id AS account,
        coalesce(sum(CASE l.side WHEN 'debit' THEN l.amount ELSE -l.amount END), 0)::text AS balance
      FROM accounts a
      LEFT JOIN (posting_lines l JOIN postings p ON p.tenant_id = l.tenant_id AND p.id = l.posting_id AND p.state = 'booked')
        ON l.tenant_id = a.tenant_id AND l.account_id = a.id
      GROUP BY a.code, a.ledger_account_id`);
    const balances = new Map<string, bigint>();
    for (const { code, account, balance } of held) {
      const row = trial.rows.find((each) => each.account_id === account);
      assert.equal(row ? BigInt(row.debits) - BigInt(row.credits) : 0n, BigInt(balance), `the ledger agrees on ${code}`);
      balances.set(code, BigInt(balance));
    }

    const booked = invoices.filter(({ unbooked }) => !unbooked);
    const sum = (of: (invoice: Kept) => bigint) => booked.reduce((all, invoice) => all + of(invoice), 0n);
    const onHold = booked.length < invoices.length ? await heldList() : [];
    for (const invoice of invoices) if (invoice.unbooked) await heldItem(invoice, onHold);
    assert.equal(balances.get(codes.receivable), sum(owing), 'the receivable account');
    assert.equal(balances.get(codes.gateway), sum(({ paid }) => paid), 'the gateway account');

    const report = await owed(server, ledger, tenant, lastDay);
    assert.ok(!('refused' in report));
    const unbooked = new Set(invoices.filter((invoice) => invoice.unbooked).map(({ number }) => number));
    const all = report.receivable.contacts.flatMap(({ name, documents }) => documents.map((document) => ({ name, ...document })));
    const listed = all.filter(({ number }) => !unbooked.has(number)).map(({ name, number, owing }) => `${name} ${number} ${owing.amount}`);
    const open = booked.filter((invoice) => owing(invoice) !== 0n);
    const wanted = open.map((invoice) => `Customer ${invoice.contact} ${invoice.number} ${owing(invoice)}`);
    assert.deepEqual(listed.sort(), wanted.sort(), 'what customers owe');
    const listedUnbooked = all.filter(({ number }) => unbooked.has(number)).reduce((total, { owing }) => total + BigInt(owing.amount), 0n);
    const off = report.receivable.control.reduce((total, { difference }) => total + BigInt(difference.amount), 0n);
    assert.equal(off, -listedUnbooked, 'the control account differs only by sales that are not booked');

    const due = await inTenant(`SELECT c.number, coalesce(sum(d.tax), 0)::text AS tax FROM documents c
      JOIN tax_rows t ON t.tenant_id = c.tenant_id AND t.document_id = c.id
      JOIN tax_dues d ON d.tenant_id = t.tenant_id AND d.tax_row_id = t.id
      GROUP BY c.number`);
    const waiting = await server.withTenant(tenant, (client) => unpaidTax(client, tenant, lastDay));
    let allDue = 0n;
    let allWaiting = 0n;
    for (const invoice of invoices) {
      const fallen = BigInt(due.find(({ number }) => number === invoice.number)?.tax ?? 0);
      const pending = waiting.find(({ number }) => number === invoice.number)?.tax ?? 0n;
      const near = (given: bigint, { tax, off }: { tax: bigint; off: bigint }, what: string) =>
        assert.ok(given >= tax - off && given <= tax + off, `${what} of ${invoice.number} is ${given}, not ${tax} within ${off}`);
      near(fallen, dueRange(invoice), 'the GST due');
      if (invoice.unbooked) continue;
      near(fallen + pending, taxRange(invoice), 'the GST');
      allDue += fallen;
      allWaiting += pending;
    }
    assert.equal(-balances.get(codes.tax)!, allDue, 'the GST account');
    assert.equal(-balances.get(codes.pending)!, allWaiting, 'the unpaid GST account');
    const gross = sum((invoice) => total(invoice) - credited(invoice));
    assert.equal(-balances.get(codes.sales)!, gross - allDue - allWaiting, 'the sales account');
  };

  for (const [done, step] of steps.entries()) {
    try {
      await apply(step);
      await book();
      await check();
    } catch (error) {
      (error as Error).message = `step ${done + 1}: ${(error as Error).message}`;
      throw error;
    }
  }
}

export async function shortest(server: Database, steps: Step[]) {
  const failure = (given: Step[]) => keep(server, given).then(() => undefined, (error: Error) => error);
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
