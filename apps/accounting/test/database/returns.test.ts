import { bookRoundingAgain } from '../../src/menu/again.ts';
import { balanceDateChoice, chooseBalanceDate, planBalanceDate, takeBackBalanceDate } from '../../src/books/balance-date-choice.ts';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { codingChoices } from '../../src/bank/choices.ts';
import { lateFor } from '../../src/books/late.ts';
import { saveCoding } from '../../src/bank/coding.ts';
import { bookJournal, journalKey } from '../../src/books/journal.ts';
import { planReversal, saveReversal } from '../../src/books/reversal.ts';
import { lineCoding, submitUndo } from '../../src/bank/submit-coding.ts';
import { Database } from '../../src/database/database.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';
import { writeOffDebt } from '../../src/documents/bad-debt.ts';
import { undoCredit } from '../../src/documents/credit-undo.ts';
import { approveInvoice } from '../../src/documents/approve-invoice.ts';
import { planHeldUse, useHeld } from '../../src/documents/held-use.ts';
import { undoRefund } from '../../src/documents/paid-other.ts';
import { createInvoiceDraft, readInvoiceFields } from '../../src/documents/invoice-drafts.ts';
import { documentDetail } from '../../src/documents/pages.ts';
import { recordCodingSupplyInfo, withdrawCodingSupplyInfo, recordSupplyInfo, withdrawSupplyInfo } from '../../src/documents/supply-info.ts';
import { holdingUpTo, listRefused } from '../../src/menu/refused.ts';
import { postingStore } from '../../src/outbox/store.ts';
import { roundingMoved } from '../../src/books/late.ts';
import { acceptedRounding, decideAmendment, requestAmendment, untakenDues } from '../../src/tax/amendments.ts';
import type { Reads } from '../../src/reports/trial-balance.ts';
import { taxAccountCheck } from '../../src/tax/account-check.ts';
import { filedReturns, isFiled } from '../../src/tax/filed.ts';
import { externalChoices, fileReturn, markExternal, markExternalThrough, postRoundingAgain, taxReturns } from '../../src/tax/filing.ts';
import { chosenRoles, setRole, usedCodes } from '../../src/tax/roles.ts';
import { taxReturn } from '../../src/tax/record.ts';
import { compareGstReturn } from '../../src/compare/gst-return.ts';
import { duesWithin, taxReturnPreview } from '../../src/tax/returns.ts';
import { changeFilingPeriod, nextFilingPeriods, periodChoice, takeBackFilingPeriod } from '../../src/tax/period-change.ts';
import { periodHolding } from '../../src/tax/return-preview.ts';
import { lastTaxed, registration, setTax, takeBackRegistration } from '../../src/tax/settings.ts';
import { takeBackElsewhere } from '../../src/tax/take-back.ts';
import { withdrawReturn } from '../../src/tax/withdraw.ts';
import { asTheLedger } from '../ledger-refusals.ts';

const name = `test_${randomUUID().replaceAll('-', '')}`;
const at = (user: string, database = name) => ({ connectionString: `postgres://${user}@postgres:5432/${database}` });
let mine: string = randomUUID();
const theirs = randomUUID();

let server: Database;

async function connected(user: string, work: (client: pg.Client) => Promise<unknown>, database = name) {
  const client = new pg.Client(at(user, database));
  await client.connect();
  try {
    await work(client);
  } finally {
    await client.end();
  }
}

const upload = randomUUID();
let bank = '';
const who = { by: 'tester', now: new Date('2025-05-01T00:00:00Z') };
const recorder = { ...who, by: { operator: 'tester' }, maxAgeDays: 4 };

const inTenant = (text: string, tenant = mine) =>
  server.withTenant(tenant, async (client) => (await client.query(text)).rows);

async function coded(date: string, amounts: string[], tax = 'standard_purchase', supplyInfo: string | string[] = 'held', back = false) {
  const line = randomUUID();
  const sign = tax === 'standard_sale' || back ? '' : '-';
  const cents = amounts.reduce((sum, amount) => sum + BigInt(sign + amount.replace('.', '')), 0n);
  await inTenant(`INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id)
    VALUES ('${mine}', '${line}', '${bank}', '${upload}')`);
  await inTenant(`INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency,
      description) VALUES ('${mine}', '${line}', '${bank}', 1, '${date}', ${cents}, 'NZD', 'x')`);
  const parts = amounts.map((amount, at) => ({
    account: '400', amount: sign + amount, tax, ...(tax === 'standard_sale' ? {} : { supplyInfo: [supplyInfo].flat()[at] ?? supplyInfo }),
  }));
  const saved = await saveCoding(server, mine, line, parts, recorder);
  assert.ok('id' in saved, JSON.stringify(saved));
  return saved.id;
}

const book = (id: string) => postingStore(server, mine).settle(id, { state: 'booked', entryId: id });

async function previewed(periodEnd: string, late?: { periodEnd: string; include: boolean }[]) {
  const preview = await taxReturnPreview(server, mine, { periodEnd, late }, who.now);
  assert.ok('id' in preview, JSON.stringify(preview));
  return preview;
}

const code = (result: object) => ('refused' in result ? (result as { refused: { code: string }[] }).refused[0].code : 'done');

const registered = { from: '2024-04-01', basis: 'payments', filingMonths: '6', cycleEndMonth: '3' };

async function opened() {
  const bankAccount = randomUUID();
  await inTenant(`INSERT INTO books VALUES ('${mine}', 'ledger', 'NZ', 'NZD', 'Pacific/Auckland')`);
  await inTenant(`INSERT INTO balance_dates (tenant_id, starts_on, month) VALUES ('${mine}', '1900-01-01', 3)`);
  for (const [id, account, type] of [
    [bankAccount, '100', 'asset'],
    [randomUUID(), '400', 'expense'],
    [randomUUID(), '490', 'expense'],
    [randomUUID(), '820', 'liability'],
  ]) {
    await inTenant(`INSERT INTO accounts (tenant_id, id, code, name, type)
      VALUES ('${mine}', '${id}', '${account}', 'x', '${type}')`);
  }
  bank = randomUUID();
  await inTenant(`INSERT INTO bank_accounts (tenant_id, id, account_id, label, currency, first_date, mapping)
    VALUES ('${mine}', '${bank}', '${bankAccount}', 'x', 'NZD', '2024-04-01', '{}')`);
  await inTenant(`INSERT INTO bank_uploads (tenant_id, id, bank_account_id, source, file_sha256)
    VALUES ('${mine}', '${upload}', '${bank}', 'file', sha256('x'))`);
  assert.equal(await setTax(server, mine, registered, who), true);
  await setRole(server, mine, { code: '820', role: 'tax' }, recorder);
}

before(async () => {
  await connected('postgres', (client) => client.query(`CREATE DATABASE ${name} OWNER accounting_migrator`), 'postgres');
  await connected('accounting_migrator', (client) => migrate(client, loadMigrations()));
  server = new Database(new pg.Pool(at('accounting_server')));
  await opened();
  await inTenant(`INSERT INTO books VALUES ('${theirs}', 'ledger', 'NZ', 'NZD', 'Pacific/Auckland')`, theirs);
  await inTenant(`INSERT INTO balance_dates (tenant_id, starts_on, month) VALUES ('${theirs}', '1900-01-01', 3)`, theirs);
  assert.equal(await setTax(server, theirs, registered, who), true);
});

after(async () => {
  await server.close();
  await connected('postgres', (client) => client.query(`DROP DATABASE ${name}`), 'postgres');
});

test('a return is recorded once, in order, with its items taken and its rounding posted', async () => {
  const early = await coded('2024-05-01', ['115.00']);
  const waiting = await coded('2024-11-01', ['10.00', '10.00', '10.00']);
  let sent = 0;
  const file = (previewId: string, tenant = mine, late = {}) =>
    fileReturn(server, async () => void sent++, tenant, { previewId, filedOn: '2025-04-20' }, recorder, late);
  assert.equal(code((await takeBackRegistration(server, mine, { user: randomUUID(), now: who.now })) as object), 'tax_used');
  await previewed('2025-03-31');
  for (const table of ['tax_registrations', 'tax_settings', 'return_previews']) {
    await assert.rejects(inTenant(`DELETE FROM ${table}`), /removed only/, table);
  }

  assert.equal(code(await file((await previewed('2025-03-31')).id)), 'earlier_period');
  assert.equal(code(await markExternal(server, mine, '2024-09-29', recorder)), 'period');
  assert.equal(code(await markExternal(server, mine, '2024-09-30', recorder)), 'unsettled');
  await book(early);
  const external = await markExternal(server, mine, '2024-09-30', recorder);
  assert.ok('taken' in external, JSON.stringify(external));
  assert.equal(external.taken, 1);
  assert.deepEqual(await takeBackElsewhere(server, mine, '2024-09-30', recorder), { returns: 1 });
  assert.deepEqual(await inTenant('SELECT FROM return_items'), []);
  const redone = await markExternal(server, mine, '2024-09-30', recorder);
  assert.equal('taken' in redone ? redone.taken : code(redone), 1);
  assert.equal(code(await file((await previewed('2025-03-31')).id)), 'unsettled');
  const held = (tenant: string) => server.withTenant(tenant, (client) => holdingUpTo(client, tenant, '2025-03-31'));
  assert.deepEqual(await held(mine), [{ what: 'Bank line: x', date: '2024-11-01', state: 'pending' }]);
  assert.deepEqual(await held(theirs), []);
  await book(waiting);

  const preview = await previewed('2025-03-31');
  assert.equal((await previewed('2025-03-31')).id, preview.id);
  const stored = await inTenant('SELECT FROM return_previews');
  const compared = await compareGstReturn(server, mine, '2025-03-31', '5=0,11=0,15=0', who.now);
  assert.ok('differences' in compared);
  assert.deepEqual(
    compared.differences.map(({ box, ours }) => [box, ours]),
    ['5', '11', '15'].map((box) => [box, BigInt(preview.boxes[box].amount)]).filter(([, ours]) => ours !== 0n),
  );
  assert.ok(compared.differences.length);
  assert.equal(compared.items.length, preview.lines.length);
  assert.equal((await inTenant('SELECT FROM return_previews')).length, stored.length);
  assert.equal(code(await file(preview.id)), 'no_role');
  assert.deepEqual(await inTenant("SELECT FROM tax_returns WHERE state = 'filed'"), []);
  await setRole(server, mine, { code: '490', role: 'tax_rounding' }, recorder);
  const set = await chosenRoles(server, mine);
  assert.deepEqual(set.filter(({ role }) => role === 'tax' || role === 'tax_rounding'), [
    { role: 'tax', code: '820' },
    { role: 'tax_rounding', code: '490' },
  ]);
  assert.ok((await chosenRoles(server, randomUUID())).every(({ code }) => code === null));
  const used = await usedCodes(server, mine);
  assert.ok(used.includes('820') && !used.includes('490'), used.join());
  assert.deepEqual(await usedCodes(server, randomUUID()), []);
  assert.equal(code(await file(preview.id, theirs)), 'no_preview');

  assert.equal(code(await file(preview.id, mine, { bookOn: '2025-04-01' })), 'book_on');
  const locked = { lockedThrough: '2025-03-31' };
  assert.equal(code(await file(preview.id, mine, locked)), 'period_locked');
  assert.equal(code(await file(preview.id, mine, { ...locked, bookOn: '2025-05-01' })), 'book_on');
  assert.deepEqual(await inTenant("SELECT FROM tax_returns WHERE state = 'filed'"), []);
  const named = { ...locked, bookOn: '2025-04-01' };
  const both = await Promise.all([file(preview.id, mine, named), file(preview.id, mine, named)]);
  assert.deepEqual(both.map(code).sort(), ['done', 'filed']);
  assert.equal(sent, 1);
  const lines = await inTenant(`SELECT l.side, l.amount::text, a.code FROM postings p
    JOIN posting_lines l ON l.tenant_id = p.tenant_id AND l.posting_id = p.id
    JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id WHERE p.kind = 'return' ORDER BY l.position`);
  assert.deepEqual(lines, [{ side: 'debit', amount: '1', code: '820' }, { side: 'credit', amount: '1', code: '490' }]);
  assert.deepEqual(await inTenant("SELECT posting_date::text AS booked, true_date::text AS stands FROM postings WHERE kind = 'return'"),
    [{ booked: '2025-04-01', stands: '2025-03-31' }]);
  assert.equal(code(await taxReturnPreview(server, mine, { periodEnd: '2025-03-31' }, who.now)), 'filed');
  assert.equal(code(await compareGstReturn(server, mine, '2025-03-31', '5=0,11=0,15=0', who.now)), 'filed');


  const unregistered = randomUUID();
  await inTenant(`INSERT INTO books VALUES ('${unregistered}', 'ledger', 'NZ', 'NZD', 'Pacific/Auckland')`, unregistered);
  assert.equal(code(await taxReturns(server, unregistered)), 'not-registered');

  const listed = await taxReturns(server, mine);
  assert.ok('returns' in listed);
  assert.deepEqual(listed.returns.map(({ state, period }) => `${state} ${period.end}`), ['filed 2025-03-31', 'external 2024-09-30']);
  assert.equal(listed.next?.end, '2025-09-30');
  const none = await taxReturns(server, theirs);
  assert.ok('returns' in none);
  assert.equal(none.returns.filter((each) => listed.returns.some(({ id }) => id === each.id)).length, 0);
  const other = await markExternal(server, theirs, '2024-09-30', recorder);
  assert.equal('taken' in other ? other.taken : code(other), 0);
  assert.deepEqual(await inTenant('SELECT FROM return_items', theirs), []);
  assert.equal((await inTenant("SELECT FROM events WHERE action = 'tax_filed'")).length, 3);
  const changed = await setTax(server, mine, { from: '2024-09-01', basis: 'payments', filingMonths: '2', cycleEndMonth: '3' }, who);
  assert.equal(code(changed as object), 'tax_booked');
  await assert.rejects(inTenant('DELETE FROM tax_returns'), /removed only/);
  await assert.rejects(inTenant('DELETE FROM return_items'), /removed only/);
  assert.equal(code(await takeBackElsewhere(server, mine, '2024-09-30', recorder)), 'later_return');
  assert.equal(code(await takeBackElsewhere(server, mine, '2025-03-31', recorder)), 'not_elsewhere');
  await assert.rejects(inTenant("DELETE FROM tax_returns WHERE state = 'external'"), /removed only/);
  assert.deepEqual(((await externalChoices(server, mine, recorder.now)) as { recorded: object }).recorded, []);
  const unmake = () => takeBackRegistration(server, theirs, { user: randomUUID(), now: who.now });
  assert.equal(code((await unmake()) as object), 'tax_used');
  await assert.rejects(inTenant('DELETE FROM tax_settings', theirs), /removed only/);
  assert.deepEqual(await takeBackElsewhere(server, theirs, '2024-09-30', recorder), { returns: 1 });
  await assert.rejects(inTenant('UPDATE tax_returns SET note = null'), /permission denied/);

  await book(await coded('2025-03-01', ['23.00'], 'standard_sale'));
  const next = await previewed('2025-09-30', [{ periodEnd: '2025-03-31', include: true }]);
  assert.equal(next.late[0].items.length, 1);
  const later = { ...recorder, now: new Date('2025-10-20T00:00:00Z') };
  const given = { previewId: next.id, filedOn: '2025-10-20' };
  const again = () => fileReturn(server, null, mine, given, later, {}).then(code);
  const posted = () => postRoundingAgain(server, mine, '2025-03-31', recorder, {});
  assert.equal(await again(), 'unsettled');
  assert.equal(code(await posted()), 'no_posting');
  const [rounding] = await inTenant("SELECT id FROM postings WHERE kind = 'return'");
  await postingStore(server, mine).settle(rounding.id, { state: 'refused', refusal: 'PERIOD_LOCKED' });
  assert.ok((await server.withTenant(mine, (client) => listRefused(client, mine))).bookings.map(({ what }) => what).some((what) => /^GST return, .+ to 31 Mar 2025$/.test(what)));
  assert.equal(await again(), 'unsettled');
  const offered = () => server.withTenant(mine, async (client) => (await listRefused(client, mine)).bookings);
  const [line] = await offered();
  assert.deepEqual([line!.step, line!.canDeal], ['rounding', undefined]);
  const asked = { tenant: mine, posting: rounding.id, user: randomUUID(), now: later.now, late: {} };
  await inTenant(`INSERT INTO users (tenant_id, id, name, role) VALUES ('${mine}', '${asked.user}', 'Owner', 'owner')`);
  assert.equal(await bookRoundingAgain(server, asked), 'booked');
  assert.equal(await bookRoundingAgain(server, asked), 'booked');
  assert.deepEqual(await offered(), []);
  assert.equal(code(await posted()), 'no_posting');
  const queued = await inTenant("SELECT id FROM postings WHERE kind = 'return' AND state = 'pending'");
  assert.equal(queued.length, 1);
  await book(queued[0].id);
  assert.equal(await again(), 'done');
  const filed = await server.withTenant(mine, async (client) => {
    const found = await registration(client, mine);
    assert.ok(!('refused' in found));
    return filedReturns(client, mine, found);
  });
  assert.deepEqual(filed.map(({ figures }) => figures?.carried), [undefined, 300n, 0n]);
  const filedBy = await server.withTenant(mine, async (client) => {
    const found = await registration(client, mine);
    assert.ok(!('refused' in found));
    return [await isFiled(client, mine, found, '2025-03-31'), await isFiled(client, mine, found, '2099-03-31')];
  });
  assert.deepEqual(filedBy, [true, false]);

  await book(await coded('2024-06-01', ['23.00'], 'standard_sale'));
  const included = await previewed('2026-03-31', [{ periodEnd: '2024-09-30', include: true }]);
  assert.deepEqual(included.late.map(({ period, items }) => [period.end, items.length]), [['2024-09-30', 1]]);
  assert.equal(included.boxes['5'].amount, '2300');
  const left = await previewed('2026-03-31', [{ periodEnd: '2024-09-30', include: false }]);
  assert.equal(left.boxes['5'].amount, '0');
  assert.equal(left.unfiled.count, 0);

  await amended(listed.returns[0].id, later);
});

async function amended(period: string, later: typeof recorder) {
  const untaken = async () => {
    const read = await untakenDues(server, mine, period);
    assert.ok(read && 'items' in read, JSON.stringify(read));
    return read.items.map(({ id }) => id);
  };
  await book(await coded('2025-03-02', ['0.04', '0.04', '0.04'], 'standard_sale'));
  const missed = await untaken();
  const asked = { dueIds: missed, requestedOn: '2025-10-20', note: 'checked' };
  assert.equal(await untakenDues(server, theirs, period), undefined);
  assert.equal(await untakenDues(server, mine, 'x'), undefined);
  const ask = () => requestAmendment(server, mine, period, asked, later);
  const counted = () => server.withTenant(mine, async (client) => {
    const found = await registration(client, mine);
    assert.ok(!('refused' in found));
    return filedReturns(client, mine, found);
  });
  const before = await counted();
  const answer = (id: string, outcome: 'accepted' | 'declined', late = {}) =>
    decideAmendment(server, null, mine, id, { outcome, decidedOn: '2025-10-20' }, later, late);
  assert.equal(await requestAmendment(server, theirs, period, asked, later), undefined);

  const first = await ask();
  assert.ok(first && 'id' in first, JSON.stringify(first));
  assert.deepEqual(await untaken(), []);
  assert.deepEqual(await counted(), before);
  assert.equal(code((await ask())!), 'requested');
  const elsewhere = { outcome: 'declined' as const, decidedOn: '2025-10-20' };
  assert.equal(await decideAmendment(server, null, theirs, first.id, elsewhere, later, {}), undefined);
  await assert.rejects(inTenant('UPDATE return_items SET released_at = now()'), /released only when/);
  await assert.rejects(inTenant('UPDATE return_items SET late_reason = null'), /permission denied/);
  assert.equal(code((await answer(first.id, 'declined', { lockedThrough: '2025-03-31' }))!), 'done');
  assert.deepEqual(await untaken(), missed);

  const second = await ask();
  assert.ok(second && 'id' in second, JSON.stringify(second));
  const decided = await acceptedRounding(server, mine, second.id);
  assert.ok(decided && 'end' in decided);
  assert.equal(await roundingMoved(server, mine, decided.end, { lockedThrough: '2025-03-30' }), undefined);
  assert.deepEqual(await roundingMoved(server, mine, decided.end, { lockedThrough: '2025-03-31' }),
    { bookedOn: '2025-04-01', years: { counts: '2026-03-31', not: '2025-03-31' } });
  const unnamed = await answer(second.id, 'accepted', { lockedThrough: '2025-03-31' });
  assert.ok(unnamed && 'refused' in unnamed);
  assert.deepEqual([unnamed.refused[0].code, unnamed.refused[0].value], ['period_locked', '2025-04-01']);
  const named = { lockedThrough: '2025-03-31', bookOn: '2025-04-01' };
  const both = await Promise.all([answer(second.id, 'accepted', named), answer(second.id, 'accepted', named)]);
  assert.deepEqual(both.map((done) => code(done!)).sort(), ['decided', 'done']);
  for (const change of ["UPDATE return_decisions SET outcome = 'declined'", 'DELETE FROM return_decisions']) {
    await assert.rejects(inTenant(change), /permission denied/);
  }
  const listed = await taxReturns(server, mine);
  assert.ok('returns' in listed);
  const versions = listed.returns.filter(({ period }) => period.end === '2025-03-31');
  assert.deepEqual(versions.map(({ version, state }) => `${version} ${state}`), ['3 accepted', '2 declined', '1 filed']);
  assert.equal(BigInt(versions[0].boxes!['5'].amount), BigInt(versions[2].boxes!['5'].amount) + 2312n);
  assert.deepEqual(await untaken(), []);
  const held = async (id: string) => {
    const { lines, late } = (await taxReturn(server, mine, id))!;
    const ids = [...lines, ...late.flatMap(({ items }) => items)].map((item) => item.id);
    return missed.filter((due) => ids.includes(due)).length;
  };
  assert.deepEqual(await Promise.all([versions[2].id, first.id, second.id].map(held)), [0, missed.length, missed.length]);
  const rounded = await inTenant(`SELECT l.side, l.amount::text, a.code FROM postings p
    JOIN posting_lines l ON l.tenant_id = p.tenant_id AND l.posting_id = p.id
    JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
    WHERE p.external_id = 'acc:ret/${second.id}' ORDER BY l.position`);
  assert.deepEqual(rounded, [{ side: 'debit', amount: '1', code: '820' }, { side: 'credit', amount: '1', code: '490' }]);
  const dated = (id: string) =>
    inTenant(`SELECT posting_date::text AS booked, true_date::text AS stands FROM postings WHERE id = '${id}'`);
  const [sent] = await inTenant(`SELECT id FROM postings WHERE external_id = 'acc:ret/${second.id}'`);
  assert.deepEqual(await dated(sent.id), [{ booked: '2025-04-01', stands: '2025-03-31' }]);
  await postingStore(server, mine).settle(sent.id, { state: 'refused', refusal: 'PERIOD_LOCKED' });
  const again = (late: object) => postRoundingAgain(server, mine, '2025-03-31', recorder, late);
  assert.equal(code(await again({ lockedThrough: '2025-04-30' })), 'period_locked');
  const resent = await again({ lockedThrough: '2025-04-30', bookOn: '2025-05-01' });
  assert.ok('id' in resent, JSON.stringify(resent));
  assert.deepEqual(await dated(resent.id), [{ booked: '2025-05-01', stands: '2025-03-31' }]);
  assert.deepEqual(await inTenant(`SELECT external_id FROM postings WHERE id = '${resent.id}'`),
    [{ external_id: `acc:ret/${second.id}` }]);
  await book(resent.id);
  assert.equal(code((await ask())!), 'not_untaken');
  await inTenant("UPDATE accounts SET ledger_account_id = code WHERE code = '820' AND ledger_account_id IS NULL");
  const checked = await taxAccountCheck(server, ledger, mine, '2099-12-31');
  assert.ok(!('refused' in checked), JSON.stringify(checked));
  const [filed, change] = [versions[2], versions[0]].map(({ boxes }) => BigInt(boxes!['15'].amount));
  assert.deepEqual(
    checked.returns.filter(({ period }) => period.end === '2025-03-31').map(({ toPay, difference }) => [toPay.amount, difference.amount]),
    [[String(filed), '0'], [String(change - filed), '0']],
  );
}

async function paidBill(number: string, paidOn: string, supplyInfo = 'not_held', tax = 1500) {
  const [bill, line] = [randomUUID(), randomUUID()];
  await inTenant(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
    VALUES ('${mine}', '${bill}', 'bill', '${number}', 'x', '2024-05-01', 'NZD')`);
  await inTenant(`INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross)
    SELECT tenant_id, '${bill}', 1, id, ${11500 - tax}, ${tax}, 11500 FROM accounts WHERE code = '400'`);
  await inTenant(`INSERT INTO tax_rows (tenant_id, id, document_id, registration_id, position, direction, code, supply_info,
      currency, net, tax, gross, home_net, home_tax, home_gross)
    SELECT tenant_id, '${randomUUID()}', '${bill}', id, 1, 'purchase', '${tax ? 'standard_purchase' : 'zero_purchase'}', '${supplyInfo}',
      'NZD', ${11500 - tax}, ${tax}, 11500, ${11500 - tax}, ${tax}, 11500 FROM tax_registrations`);
  await inTenant(`INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id)
    VALUES ('${mine}', '${line}', '${bank}', '${upload}')`);
  await inTenant(`INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency,
      description) VALUES ('${mine}', '${line}', '${bank}', 1, '${paidOn}', -11500, 'NZD', 'x')`);
  const saved = await saveCoding(server, mine, line, [{ document: bill, amount: '-115.00' }], recorder);
  assert.ok('id' in saved, JSON.stringify(saved));
  await book(saved.id);
  return bill;
}

test('a bill paid before its tax invoice was held is claimed from the day it was held', async () => {
  mine = randomUUID();
  await opened();
  assert.equal(code(await markExternal(server, mine, '2024-09-30', recorder)), 'done');
  await book(await coded('2024-06-01', ['23.00'], 'standard_sale'));
  await inTenant("UPDATE accounts SET role = NULL WHERE role = 'tax_pending'");
  for (const [account, role] of [['610', 'payable'], ['830', 'tax_pending']]) {
    await inTenant(`INSERT INTO accounts (tenant_id, id, code, name, type, role)
      VALUES ('${mine}', '${randomUUID()}', '${account}', 'x', 'liability', '${role}')`);
  }
  const [heldLater, heldBefore] = [await paidBill('1', '2024-08-01'), await paidBill('2', '2024-08-02')];
  const numbers = (items: { document: { number: string } | null }[]) => items.flatMap(({ document }) => document?.number ?? []);
  assert.deepEqual(numbers((await previewed('2025-03-31')).unclaimed), ['1', '2']);

  const record = (document: string, heldOn: string, tenant = mine) =>
    recordSupplyInfo(server, tenant, { document, heldOn, by: recorder.by, now: who.now });
  const offered = async () => (await documentDetail(server, mine, 'bill', heldLater, () => true))!.actions;
  assert.ok((await offered()).includes('supply_information'));
  assert.equal(await record(heldLater, '2024-11-01', theirs), undefined);
  assert.equal(code((await record(heldLater, '2025-05-02'))!), 'bad_date');
  assert.equal(code((await record(heldLater, '2024-11-01'))!), 'done');
  assert.equal(code((await record(heldLater, '2024-11-01'))!), 'done');
  assert.equal(code((await record(heldLater, '2024-11-02'))!), 'held_already');
  assert.equal(code((await record(heldBefore, '2024-07-01'))!), 'done');

  assert.ok(!(await offered()).includes('supply_information'));

  const preview = await previewed('2025-03-31');
  assert.deepEqual(numbers(preview.unclaimed), []);
  assert.deepEqual(preview.lines.filter(({ document }) => document).map(({ date }) => date), ['2024-11-01']);
  const late = preview.late.flatMap(({ items }) => items).filter(({ document }) => document);
  assert.deepEqual(late.map(({ date, document }) => [date, document!.number]), [['2024-08-02', '2']]);
  assert.equal(code((await record(await paidBill('3', '2025-01-10', 'held'), '2025-01-10'))!), 'held_already');

  const [invoice, untaxed] = [randomUUID(), randomUUID()];
  for (const [id, kind] of [[invoice, 'invoice'], [untaxed, 'bill']]) {
    await inTenant(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
      VALUES ('${mine}', '${id}', '${kind}', 'other', 'x', '2024-05-01', 'NZD')`);
  }
  assert.equal(await record(invoice, '2025-01-10'), undefined);
  assert.equal(code((await record(untaxed, '2025-01-10'))!), 'held_already');

  const unheld = await paidBill('4', '2025-02-01');
  const untaxedBill = await paidBill('5', '2024-12-01', 'not_held', 0);
  const marked = await markExternal(server, mine, '2025-03-31', recorder);
  assert.ok('taken' in marked, JSON.stringify(marked));
  const read = async () => (await taxReturn(server, mine, marked.id))!;
  const kept = await read();
  assert.equal(code((await record(unheld, '2025-05-01'))!), 'done');
  assert.equal(code((await record(untaxedBill, '2025-05-01'))!), 'done');
  assert.deepEqual(await read(), kept);
  assert.deepEqual(kept.late.map(({ period, items }) => [period.end, items.map(({ date }) => date)]), [['2024-09-30', ['2024-08-02']]]);
  assert.deepEqual(kept.lines.flatMap(({ date, document }) => (document ? [[date, document.number]] : [])),
    [['2024-11-01', '1'], ['2024-12-01', '5'], ['2025-01-10', '3']]);
  assert.equal(await taxReturn(server, theirs, marked.id), undefined);
  const next = await previewed('2025-09-30');
  assert.deepEqual(next.lines.filter(({ document }) => document).map(({ document }) => document!.number), ['4']);
  assert.deepEqual(next.late.flatMap(({ items }) => items.map(({ tax }) => tax.amount)), ['300']);
  assert.equal((await inTenant("SELECT FROM events WHERE action = 'supply_info_recorded'")).length, 4);
  assert.deepEqual(await inTenant('SELECT FROM supply_information', theirs), []);
  await assert.rejects(inTenant('DELETE FROM supply_information'), /permission denied/);
  await book(await coded('2025-03-02', ['23.00'], 'standard_sale'));
  const left = await untakenDues(server, mine, marked.id);
  assert.ok(left && 'items' in left, JSON.stringify(left));
  const dueIds = left.items.map(({ id }) => id).sort();
  const asked = await requestAmendment(server, mine, marked.id, { dueIds, requestedOn: '2025-05-02' },
    { ...recorder, now: new Date('2025-05-02T00:00:00Z') });
  assert.ok(asked && 'id' in asked, JSON.stringify(asked));
  const change = (await taxReturn(server, mine, asked.id))!;
  const held = [...change.lines, ...change.late.flatMap(({ items }) => items)].map(({ id }) => id).sort();
  assert.deepEqual([change.changeOnly, kept.changeOnly, held], [true, false, dueIds]);
  const listed = async () => {
    const found = await taxAccountCheck(server, ledger, mine, '2099-12-31');
    assert.ok(!('refused' in found), JSON.stringify(found));
    return found.returns.filter(({ period }) => period.end === change.period.end).map(({ toPay, difference }) => [toPay.amount, difference.amount]);
  };
  const before = await listed();
  await decideAmendment(server, null, mine, asked.id, { outcome: 'accepted', decidedOn: '2025-05-20' },
    { ...recorder, now: new Date('2025-05-20T00:00:00Z') }, {});
  const once = [...before, [change.boxes!['15'].amount, '0']];
  assert.deepEqual(await listed(), once);
  await book(await coded('2025-03-03', ['11.50'], 'standard_sale'));
  const more = await untakenDues(server, mine, marked.id);
  assert.ok(more && 'items' in more, JSON.stringify(more));
  const again = await requestAmendment(server, mine, marked.id,
    { dueIds: more.items.map(({ id }) => id).sort(), requestedOn: '2025-05-21' },
    { ...recorder, now: new Date('2025-05-21T00:00:00Z') });
  assert.ok(again && 'id' in again, JSON.stringify(again));
  await decideAmendment(server, null, mine, again.id, { outcome: 'accepted', decidedOn: '2025-05-22' },
    { ...recorder, now: new Date('2025-05-22T00:00:00Z') }, {});
  const second = (await taxReturn(server, mine, again.id))!;
  assert.deepEqual(await listed(), [...once, [second.boxes!['15'].amount, '0']]);
});

const ledgerLines = (account: string, to: string) =>
  inTenant(`SELECT p.entry_id, p.external_id AS entry_external_id, p.posting_date::text AS posting_date,
      'SIDE_' || upper(l.side) AS side, l.amount::text, l.currency
    FROM postings p JOIN posting_lines l ON l.tenant_id = p.tenant_id AND l.posting_id = p.id
    JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
    WHERE p.state = 'booked' AND a.ledger_account_id = '${account}' AND p.posting_date <= '${to}'`);

const ledger = asTheLedger({
  async listAccountLines(_tenant: string, _ledger: string, account: string, { to_date }: { to_date: string }) {
    return { lines: await ledgerLines(account, to_date), next_page_token: '' };
  },
  async getBalance(_tenant: string, _ledger: string, account: string, date: string) {
    const lines = await ledgerLines(account, date);
    const of = (side: string) => String(lines.reduce((sum, line) => sum + (line.side === side ? BigInt(line.amount) : 0n), 0n));
    return { totals: [{ currency: 'NZD', debits: of('SIDE_DEBIT'), credits: of('SIDE_CREDIT') }] };
  },
}) as unknown as Reads;

test('a purchase coded without its tax invoice is claimed from the day it was held', async () => {
  mine = randomUUID();
  await opened();
  assert.equal(code(await markExternal(server, mine, '2024-09-30', recorder)), 'done');
  const coding = await coded('2024-08-01', ['115.00'], 'standard_purchase', 'not_held');
  await book(coding);
  const [{ line }] = await inTenant(`SELECT line_id AS line FROM bank_matches WHERE posting_id = '${coding}'`);
  const shown = async (may = true) => (await lineCoding(server, mine, line, () => may))!.coding;
  const { key } = (await shown())!;
  assert.equal((await shown())!.supplyWanted, true);
  assert.equal((await shown(false))!.supplyWanted, undefined);
  assert.equal((await shown())!.refund, undefined);
  const refund = await coded('2025-04-01', ['23.00'], 'standard_purchase', 'held', true);
  await book(refund);
  const [returned] = await inTenant(`SELECT line_id AS line FROM bank_matches WHERE posting_id = '${refund}'`);
  assert.equal((await lineCoding(server, mine, returned.line, () => true))!.coding!.refund, true);
  const before = await previewed('2025-03-31');
  assert.deepEqual(before.unclaimed.map(({ bankLineId }) => bankLineId), [line]);

  const record = (heldOn: string, asked = key, tenant = mine) =>
    recordCodingSupplyInfo(server, tenant, { line, key: asked, heldOn, by: recorder.by, now: who.now });
  assert.equal(await record('2024-11-01', key, theirs), undefined);
  assert.equal(code((await record('2024-11-01', 'acc:bank/other/1'))!), 'not_coded');
  assert.equal(code((await record('2025-05-02'))!), 'bad_date');
  assert.deepEqual(await record('2024-11-01'), { bankLineId: line, heldOn: '2024-11-01' });
  assert.equal(code((await record('2024-11-01'))!), 'done');
  assert.equal(code((await record('2024-11-02'))!), 'held_already');
  assert.equal((await shown())!.supplyWanted, undefined);
  assert.equal((await shown())!.supplyWithdrawable, true);
  assert.equal((await shown(false))!.supplyWithdrawable, undefined);
  const withdraw = (asked = key, tenant = mine, of = line) =>
    withdrawCodingSupplyInfo(server, tenant, { line: of, key: asked, by: recorder.by, now: who.now });
  assert.equal(await withdraw(key, theirs), undefined);
  assert.equal(code((await withdraw('acc:bank/other/1'))!), 'not_coded');
  assert.deepEqual([await withdraw(), await withdraw()], [{ bankLineId: line }, { bankLineId: line }]);
  assert.equal((await shown())!.supplyWanted, true);
  assert.equal((await shown())!.supplyWithdrawable, undefined);
  assert.deepEqual((await previewed('2025-03-31')).unclaimed.map(({ bankLineId }) => bankLineId), [line]);
  assert.deepEqual(await record('2024-11-01'), { bankLineId: line, heldOn: '2024-11-01' });

  const preview = await previewed('2025-03-31');
  assert.deepEqual(preview.unclaimed, []);
  const [{ account }] = await inTenant(`SELECT bank_account_id AS account FROM bank_lines WHERE id = '${line}'`);
  assert.deepEqual(preview.lines.map(({ date, bankLineId, bankAccountId }) => [date, bankLineId, bankAccountId]), [['2024-11-01', line, account]]);
  await assert.rejects(inTenant('DELETE FROM coding_supply_information'));
  const held = await coded('2024-10-02', ['115.00'], 'standard_purchase', 'held');
  await book(held);
  const [other] = await inTenant(`SELECT line_id AS line FROM bank_matches WHERE posting_id = '${held}'`);
  const already = (await lineCoding(server, mine, other.line, () => true))!.coding!;
  assert.equal(already.supplyWanted, undefined);
  const again = { line: other.line, key: already.key, heldOn: '2024-11-01', by: recorder.by, now: who.now };
  assert.equal(code((await recordCodingSupplyInfo(server, mine, again))!), 'held_already');
  assert.equal(code((await withdraw(already.key, mine, other.line))!), 'held_at_coding');
  const marked = await markExternal(server, mine, '2025-03-31', recorder);
  assert.ok('taken' in marked, JSON.stringify(marked));
  const recorded = (await taxReturn(server, mine, marked.id))!.lines;
  assert.deepEqual(recorded.map(({ date }) => date).sort(), ['2024-10-02', '2024-11-01']);
  assert.deepEqual(recorded.map(({ bankAccountId }) => bankAccountId), [account, account]);
  assert.equal(code((await withdraw())!), 'claimed');
  assert.equal((await shown())!.supplyWithdrawable, undefined);
  assert.equal((await inTenant("SELECT FROM events WHERE action = 'supply_info_recorded'")).length, 2);
  assert.equal((await inTenant("SELECT FROM events WHERE action = 'supply_info_withdrawn'")).length, 1);
  const versions = await inTenant('SELECT held_on::text AS held FROM coding_supply_information ORDER BY version');
  assert.deepEqual(versions.map(({ held }) => held), ['2024-11-01', null, '2024-11-01']);
  assert.deepEqual(await inTenant('SELECT FROM coding_supply_information', theirs), []);
});

test('the periods offered as filed elsewhere say what these books hold through each', async () => {
  mine = randomUUID();
  await opened();
  const opening = randomUUID();
  await inTenant(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date) VALUES ('${mine}', '${opening}', 'opening', 'acc:opening/1', '2025-10-15')`);
  await inTenant(`UPDATE postings SET state = 'booked', entry_id = 'e' WHERE id = '${opening}'`);
  await book(await coded('2024-04-10', ['23.00']));
  await book(await coded('2024-10-03', ['115.00'], 'standard_sale'));
  const choices = await externalChoices(server, mine, new Date('2026-04-10T00:00:00Z'));
  assert.ok('periods' in choices, JSON.stringify(choices));
  assert.deepEqual(choices.periods.map(({ end, entries, gst }) => [end, entries, gst.amount]), [
    ['2024-09-30', 1, '-300'],
    ['2025-03-31', 2, '1200'],
    ['2025-09-30', 2, '1200'],
    ['2026-03-31', 2, '1200'],
  ]);
});

test('a late tax invoice is taken back though a return holds the part coded with one', async () => {
  mine = randomUUID();
  await opened();
  const coding = await coded('2024-10-02', ['115.00', '23.00'], 'standard_purchase', ['held', 'not_held']);
  const sale = await coded('2024-10-03', ['115.00'], 'standard_sale');
  await book(coding);
  await book(sale);
  assert.equal(code(await markExternal(server, mine, '2024-09-30', recorder)), 'done');
  const marked = await markExternal(server, mine, '2025-03-31', recorder);
  assert.ok('taken' in marked, JSON.stringify(marked));
  const asked = async (id: string) => {
    const [{ line }] = await inTenant(`SELECT line_id AS line FROM bank_matches WHERE posting_id = '${id}'`);
    return { line, key: (await lineCoding(server, mine, line, () => true))!.coding!.key, by: recorder.by, now: who.now };
  };
  const late = await asked(coding);
  assert.deepEqual(await recordCodingSupplyInfo(server, mine, { ...late, heldOn: '2025-04-10' }), { bankLineId: late.line, heldOn: '2025-04-10' });
  assert.equal((await lineCoding(server, mine, late.line, () => true))!.coding!.supplyWithdrawable, true);
  assert.deepEqual(await withdrawCodingSupplyInfo(server, mine, late), { bankLineId: late.line });
  assert.equal(code((await withdrawCodingSupplyInfo(server, mine, await asked(sale)))!), 'no_tax');
});

test('a tax invoice marked held can be marked not held until a return takes its tax', async () => {
  mine = randomUUID();
  await opened();
  assert.equal(code(await markExternal(server, mine, '2024-09-30', recorder)), 'done');
  await inTenant("UPDATE accounts SET role = NULL WHERE role = 'tax_pending'");
  for (const [account, role] of [['610', 'payable'], ['830', 'tax_pending']]) {
    await inTenant(`INSERT INTO accounts (tenant_id, id, code, name, type, role)
      VALUES ('${mine}', '${randomUUID()}', '${account}', 'x', 'liability', '${role}')`);
  }
  const bill = await paidBill('1', '2024-10-01', 'held');
  const untaxed = randomUUID();
  await inTenant(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
    VALUES ('${mine}', '${untaxed}', 'bill', 'other', 'x', '2024-10-02', 'NZD')`);
  const asked = { by: recorder.by, now: who.now };
  const record = (heldOn: string) => recordSupplyInfo(server, mine, { document: bill, heldOn, ...asked });
  const withdraw = (document = bill, tenant = mine) => withdrawSupplyInfo(server, tenant, { document, ...asked });
  const offered = async () => (await documentDetail(server, mine, 'bill', bill, () => true))!.actions;
  const dates = async () => (await previewed('2025-03-31')).lines.map(({ date }) => date);
  const waiting = async () => (await previewed('2025-03-31')).unclaimed.map(({ document }) => document!.number);

  assert.ok((await offered()).includes('withdraw_supply_information'));
  assert.equal(await withdraw(bill, theirs), undefined);
  assert.equal(code((await withdraw(untaxed))!), 'no_tax');
  assert.equal(code((await withdraw())!), 'done');
  assert.equal(code((await withdraw())!), 'done');
  assert.deepEqual([await dates(), await waiting()], [[], ['1']]);
  assert.ok((await offered()).includes('supply_information'));
  assert.ok(!(await offered()).includes('withdraw_supply_information'));

  assert.equal(code((await record('2025-01-15'))!), 'done');
  assert.deepEqual([await dates(), await waiting()], [['2025-01-15'], []]);
  assert.equal(code((await withdraw())!), 'done');
  assert.equal(code((await record('2025-02-15'))!), 'done');
  assert.deepEqual(await dates(), ['2025-02-15']);
  assert.equal((await inTenant("SELECT FROM events WHERE action = 'supply_info_withdrawn'")).length, 2);

  assert.ok('taken' in (await markExternal(server, mine, '2025-03-31', recorder)));
  assert.equal(code((await withdraw())!), 'claimed');
  assert.ok(!(await offered()).includes('withdraw_supply_information'));
});

test('the tax account is explained by dues and the payment of a return, and tax pending never claimed for a bill is listed', async () => {
  mine = randomUUID();
  await opened();
  await inTenant("UPDATE accounts SET role = NULL WHERE role = 'tax_pending'");
  for (const [account, type, role] of [['610', 'liability', 'payable'], ['830', 'liability', 'tax_pending']]) {
    await inTenant(`INSERT INTO accounts (tenant_id, id, code, name, type, role)
      VALUES ('${mine}', '${randomUUID()}', '${account}', 'x', '${type}', '${role}')`);
  }
  await inTenant("UPDATE accounts SET ledger_account_id = code WHERE code IN ('820', '830')");
  await book(await coded('2024-05-01', ['230.00'], 'standard_sale'));
  await paidBill('1', '2024-06-01', 'held');
  await paidBill('2', '2025-01-15', 'held');
  const preview = await previewed('2024-09-30');
  const given = { previewId: preview.id, filedOn: '2024-10-20' };
  assert.equal(code(await fileReturn(server, null, mine, given, recorder, {})), 'done');
  const line = randomUUID();
  await inTenant(`INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id)
    VALUES ('${mine}', '${line}', '${bank}', '${upload}')`);
  await inTenant(`INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency,
      description) VALUES ('${mine}', '${line}', '${bank}', 1, '2024-10-28', -1500, 'NZD', 'Inland Revenue')`);
  const paid = await saveCoding(server, mine, line, [{ account: '820', amount: '-15.00', tax: 'outside' }], recorder);
  assert.ok('id' in paid, JSON.stringify(paid));
  await book(paid.id);

  const found = await taxAccountCheck(server, ledger, mine, '2024-12-31');
  assert.ok(!('refused' in found), JSON.stringify(found));
  assert.deepEqual([found.balance.amount, found.dues.amount, found.coded.amount], ['0', '1500', '-1500']);
  assert.deepEqual(found.others, []);
  assert.deepEqual(
    found.movements.map(({ description, bankLineId, bankAccountId }) => [description, bankLineId, bankAccountId]),
    [['Inland Revenue', line, bank]],
  );
  assert.deepEqual(
    found.returns.map(({ toPay, difference, settled }) => [toPay.amount, difference.amount, settled?.date]),
    [['1500', '0', '2024-10-28']],
  );
  assert.deepEqual(
    [found.pending?.ledger.amount, found.pending?.documents.amount, found.pending?.difference.amount],
    ['1500', '-1500', '3000'],
  );
  const other = await taxAccountCheck(server, ledger, theirs, '2024-12-31');
  assert.equal(code(other), 'no_role');

  const [{ key }] = await inTenant(`SELECT external_id AS key FROM postings WHERE id = '${paid.id}'`);
  const user = randomUUID();
  await inTenant(`INSERT INTO users (tenant_id, id, name) VALUES ('${mine}', '${user}', 'Sam')`);
  const undone = await submitUndo(server, { tenant: mine, user, line, key });
  assert.ok(undone && 'undo' in undone, JSON.stringify(undone));
  const [reversal] = await inTenant(`SELECT id FROM postings WHERE reverses_posting_id = '${paid.id}'`);
  await book(reversal.id);
  const again = await taxAccountCheck(server, ledger, mine, '2099-12-31');
  assert.ok(!('refused' in again), JSON.stringify(again));
  assert.deepEqual([again.balance.amount, again.dues.amount, again.coded.amount], ['0', '0', '0']);
  assert.equal(again.returns[0].settled, null);
  const journal = {
    id: randomUUID(),
    date: '2024-11-01',
    reason: 'GST put right',
    lines: [
      { account: '820', side: 'debit' as const, amount: '1.00' },
      { account: '400', side: 'credit' as const, amount: '1.00' },
    ],
  };
  const written = await bookJournal(server, { tenant: mine, by: recorder.by, journal, now: new Date(), save: true });
  assert.ok('posting' in written, JSON.stringify(written));
  await book(written.posting!);
  const listed = await taxAccountCheck(server, ledger, mine, '2099-12-31');
  assert.ok(!('refused' in listed), JSON.stringify(listed));
  assert.deepEqual(
    listed.movements.map(({ description }) => description).sort(),
    [...again.movements.map(({ description }) => description), 'GST put right'].sort(),
  );
});

test('a coded journal line is due on the journal date until the journal is undone', async () => {
  const date = '2026-06-01';
  const journal = {
    id: randomUUID(),
    date,
    reason: 'Private use',
    lines: [
      { account: '400', side: 'debit' as const, amount: '115.00', tax: 'standard_purchase', supplyInfo: 'held' },
      { account: '490', side: 'credit' as const, amount: '115.00' },
    ],
  };
  const booking = () => bookJournal(server, { tenant: mine, by: recorder.by, journal, now: new Date(), save: true });
  const reached = () => server.withTenant(mine, (client) => lastTaxed(client, mine));
  const earlier = await reached();
  const first = await booking();
  assert.ok('posting' in first);
  assert.deepEqual(await booking(), { posting: first.posting, rows: [{ position: 1, code: 'standard_purchase', tax: 1500n, direction: 'purchase' }], currency: 'NZD' });
  await book(first.posting!);
  const second = await bookJournal(server, { tenant: mine, by: recorder.by, journal: { ...journal, id: randomUUID(), reason: 'Refused one' }, now: new Date(), save: true });
  assert.ok('posting' in second);
  await postingStore(server, mine).settle(second.posting!, { state: 'refused', refusal: 'PERIOD_LOCKED' });
  assert.ok((await server.withTenant(mine, (client) => listRefused(client, mine))).bookings.map(({ what }) => what).includes('Journal: Refused one'));
  const due = () =>
    server.withTenant(mine, async (client) => ({
      dues: (await duesWithin(client, mine, date, date)).map(({ tax, description }) => [tax, description]),
      last: await lastTaxed(client, mine),
    }));
  assert.deepEqual(await due(), { dues: [[1500n, 'Private use']], last: date });
  const original = await planReversal(server, mine, journalKey(journal.id));
  assert.ok(!('refused' in original));
  await book((await saveReversal(server, mine, original)) as string);
  const after = await due();
  assert.deepEqual(after.dues, [[1500n, 'Private use'], [-1500n, 'Private use']]);
  assert.equal(after.last, earlier);
});

test('a typed box 9 adjustment is a due of the return, in box 9', async () => {
  const date = '2027-06-01';
  const [{ code }] = await inTenant("SELECT code FROM accounts WHERE role = 'tax'");
  const journal = {
    id: randomUUID(),
    date,
    reason: 'Entertainment, the part not deductible',
    lines: [
      { account: '400', side: 'debit' as const, amount: '60.00' },
      { account: code as string, side: 'credit' as const, amount: '60.00', tax: 'input_adjustment' },
    ],
  };
  const reached = () => server.withTenant(mine, (client) => lastTaxed(client, mine));
  const earlier = await reached();
  assert.ok(earlier! < date);
  const done = await bookJournal(server, { tenant: mine, by: recorder.by, journal, now: new Date('2027-07-01'), save: true });
  assert.ok('posting' in done);
  await book(done.posting!);
  assert.equal(await reached(), date);
  const dues = async () =>
    (await server.withTenant(mine, (client) => duesWithin(client, mine, date, date))).map(({ code, tax, description }) => [code, tax, description]);
  assert.deepEqual(await dues(), [['input_adjustment', 6000n, journal.reason]]);
  const original = await planReversal(server, mine, journalKey(journal.id));
  assert.ok(!('refused' in original));
  await book((await saveReversal(server, mine, original)) as string);
  assert.equal(await reached(), earlier);
  assert.deepEqual(await dues(), [
    ['input_adjustment', 6000n, journal.reason],
    ['input_adjustment', -6000n, journal.reason],
  ]);
});

test('a reason for an item over two years old is kept with who gave it, and one left out can be claimed later', async () => {
  mine = randomUUID();
  await opened();
  const user = randomUUID();
  await inTenant(`INSERT INTO users (tenant_id, id, name) VALUES ('${mine}', '${user}', 'Sam')`);
  const later = { ...recorder, now: new Date('2027-10-10T00:00:00Z') };
  for (const end of ['2024-09-30', '2025-03-31', '2025-09-30', '2026-03-31', '2026-09-30']) {
    assert.equal(code(await markExternal(server, mine, end, later)), 'done', end);
  }
  await book(await coded('2024-05-01', ['115.00']));
  await book(await coded('2024-05-02', ['230.00']));
  const asked = async (periodEnd: string, late?: { periodEnd: string; reasons: Record<string, string> }[]) => {
    const preview = await taxReturnPreview(server, mine, { periodEnd, late }, later.now);
    assert.ok('id' in preview, JSON.stringify(preview));
    return preview;
  };
  const [first, second] = (await asked('2027-03-31')).late[0].items.map(({ id }) => id);
  const chosen = await asked('2027-03-31', [{ periodEnd: '2024-09-30', reasons: { [first]: 'mistake' } }]);
  const filed = await fileReturn(server, null, mine, { previewId: chosen.id, filedOn: '2027-04-20' }, { ...later, by: { user } }, {});
  assert.ok('id' in filed, JSON.stringify(filed));
  const kept = (await taxReturn(server, mine, filed.id))!.late.flatMap(({ items }) => items);
  assert.deepEqual(kept.map(({ id, reason, reasonBy }) => [id, reason, reasonBy]), [[first, 'mistake', 'Sam']]);
  assert.deepEqual((await asked('2027-09-30')).late.flatMap(({ items }) => items.map(({ id, advice }) => [id, advice])), [[second, 'reason_needed']]);
  const coding = await coded('2024-10-01', ['46.00'], 'standard_purchase', 'not_held');
  await book(coding);
  const [{ line }] = await inTenant(`SELECT line_id AS line FROM bank_matches WHERE posting_id = '${coding}'`);
  const { key } = (await lineCoding(server, mine, line, () => true))!.coding!;
  const held = await recordCodingSupplyInfo(server, mine, { line, key, heldOn: '2027-09-01', by: recorder.by, now: later.now });
  assert.equal(code(held!), 'done');
  const cameLate = (await asked('2027-09-30')).late.find(({ period }) => period.end === '2025-03-31')!;
  assert.deepEqual(cameLate.items.map(({ date, advice }) => [date, advice]), [['2027-09-01', 'reason_needed']]);
  const [{ id }] = cameLate.items;
  const claimed = await asked('2027-09-30', [{ periodEnd: '2025-03-31', reasons: { [id]: 'no_information' } }]);
  const next = await fileReturn(server, null, mine, { previewId: claimed.id, filedOn: '2027-10-09' }, { ...later, by: { user } }, {});
  assert.ok('id' in next, JSON.stringify(next));
  const record = (await taxReturn(server, mine, next.id))!;
  assert.deepEqual(record.late.map(({ period, items }) => [period.end, items.map((item) => [item.id, item.reason, item.reasonBy])]),
    [['2025-03-31', [[id, 'no_information', 'Sam']]]]);
  assert.ok(!record.lines.some((line) => line.id === id));
});

test('periods filed elsewhere are recorded through a day in one step, all or none', async () => {
  const tenant = randomUUID();
  await inTenant(`INSERT INTO books VALUES ('${tenant}', 'ledger', 'NZ', 'NZD', 'Pacific/Auckland')`, tenant);
  await inTenant(`INSERT INTO balance_dates (tenant_id, starts_on, month) VALUES ('${tenant}', '1900-01-01', 3)`, tenant);
  assert.equal(await setTax(server, tenant, registered, who), true);
  const at = { by: recorder.by, now: new Date('2026-04-10T00:00:00Z') };
  const recorded = () => inTenant('SELECT period_end::text AS "end" FROM tax_returns ORDER BY period_end', tenant);

  assert.equal(code(await markExternalThrough(server, tenant, '2025-09-30', at)), 'after_opening');
  assert.deepEqual(await externalChoices(server, tenant, at.now), { periods: [], next: { start: '2024-04-01', end: '2024-09-30', due: '2024-10-28' }, recorded: [] });
  const opening = randomUUID();
  await inTenant(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date) VALUES ('${tenant}', '${opening}', 'opening', 'acc:opening/1', '2025-10-01')`, tenant);
  await inTenant(`UPDATE postings SET state = 'booked', entry_id = 'e' WHERE id = '${opening}'`, tenant);
  assert.equal(code(await markExternalThrough(server, tenant, '2026-09-30', at)), 'after_opening');
  const waiting = randomUUID();
  await inTenant(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date) VALUES ('${tenant}', '${waiting}', 'opening', 'acc:opening/2', '2025-02-01')`, tenant);
  assert.equal(code(await markExternalThrough(server, tenant, '2025-09-30', at)), 'unsettled');
  assert.deepEqual(await recorded(), []);
  await inTenant(`UPDATE postings SET state = 'booked', entry_id = 'f' WHERE id = '${waiting}'`, tenant);
  assert.equal(code(await markExternalThrough(server, tenant, '2025-09-30', { ...at, now: new Date('2025-09-01T00:00:00Z') })), 'period_open');
  assert.deepEqual(await recorded(), []);
  assert.deepEqual(await markExternalThrough(server, tenant, '2025-09-30', at), { returns: 3 });
  assert.equal(code(await markExternalThrough(server, tenant, '2025-09-30', at)), 'filed');
  assert.deepEqual((await recorded()).map(({ end }) => end), ['2024-09-30', '2025-03-31', '2025-09-30']);
  const left = await externalChoices(server, tenant, at.now);
  assert.ok('periods' in left);
  assert.deepEqual([left.periods.map(({ end }) => end), left.next?.end], [['2026-03-31'], '2026-09-30']);
  assert.deepEqual(left.recorded.map(({ end }) => end), ['2025-09-30', '2025-03-31', '2024-09-30']);
  assert.deepEqual(await takeBackElsewhere(server, tenant, '2025-03-31', at), { returns: 2 });
  assert.deepEqual((await recorded()).map(({ end }) => end), ['2024-09-30']);
  assert.deepEqual(((await externalChoices(server, tenant, at.now)) as { recorded: object }).recorded, [{ start: '2024-04-01', end: '2024-09-30' }]);
  assert.equal(code(await takeBackElsewhere(server, tenant, '2025-03-31', at)), 'not_elsewhere');
  assert.deepEqual(await inTenant("SELECT reason FROM events WHERE action = 'tax_elsewhere_taken_back' ORDER BY reason", tenant), [
    { reason: '2024_10_01_to_2025_03_31' },
    { reason: '2025_04_01_to_2025_09_30' },
  ]);
});

const perPeriod = () => server.withTenant(mine, async (client) => {
  const found = await registration(client, mine);
  assert.ok(!('refused' in found));
  const periods: { start: string; dues: string[]; gross: bigint }[] = [];
  for (let day = '2024-04-01'; day <= '2025-09-30';) {
    const period = periodHolding(found, day);
    assert.ok(!('refused' in period));
    assert.equal(period.start, day);
    const dues = await duesWithin(client, mine, period.start, period.end);
    periods.push({ start: period.start, dues: dues.map(({ id }) => id), gross: dues.reduce((sum, due) => sum + due.gross, 0n) });
    day = new Date(Date.parse(period.end) + 86_400_000).toISOString().slice(0, 10);
  }
  return periods;
});

test('periods changed from the day of registration keep every booked entry in one period, and a return holds them', async () => {
  mine = randomUUID();
  await opened();
  for (const date of ['2024-04-01', '2024-09-30', '2024-10-01', '2025-03-31']) await book(await coded(date, ['115.00'], 'standard_sale'));
  const held = await coded('2024-05-31', ['23.00'], 'standard_sale');
  const totals = async () => {
    await book(held);
    const periods = await perPeriod();
    const dues = periods.flatMap((period) => period.dues);
    assert.equal(new Set(dues).size, dues.length);
    return { periods: periods.length, dues: dues.length, gross: periods.reduce((sum, period) => sum + period.gross, 0n) };
  };
  const before = await totals();
  const stale = await previewed('2024-09-30');
  const user = randomUUID();
  await inTenant(`INSERT INTO users (tenant_id, id, name) VALUES ('${mine}', '${user}', 'Sam')`);
  const by = { by: user, now: who.now };
  const asked = { filingMonths: '2', cycleEndMonth: '3', after: 'registration', confirmed: true };
  const change = () => changeFilingPeriod(server, mine, asked, by).then((done) => code(done ?? {}));
  const offered = async () => (await periodChoice(server, mine, who.now)) as { fromRegistration: unknown; last: unknown };
  assert.deepEqual((await offered()).fromRegistration, { booked: 5 });
  const refusal = async (done: ReturnType<typeof takeBackFilingPeriod>) => code((await done)!);
  assert.equal(await refusal(changeFilingPeriod(server, mine, { ...asked, confirmed: false }, by)), 'tax_confirm');
  assert.equal(await refusal(changeFilingPeriod(server, mine, { ...asked, after: 'soon' }, by)), 'date');
  assert.equal(await refusal(takeBackFilingPeriod(server, mine, '2024-04-01', by)), 'tax_last');
  assert.equal(await refusal(takeBackFilingPeriod(server, mine, '2024-05-01', by)), 'tax_last');

  await inTenant(`INSERT INTO book_closes (tenant_id, seq, to_date, user_id) VALUES ('${mine}', 1, '2024-04-30', '${user}')`);
  assert.equal(await change(), 'tax_from');
  assert.equal(code(await nextFilingPeriods(server, mine, asked)), 'tax_from');
  await inTenant(`INSERT INTO book_closes (tenant_id, seq, from_date, user_id) VALUES ('${mine}', 2, '2024-04-30', '${user}')`);
  assert.deepEqual(await nextFilingPeriods(server, mine, asked), {
    periods: [{ start: '2024-04-01', end: '2024-05-31' }, { start: '2024-06-01', end: '2024-07-31' }],
    due: '2024-06-28',
  });
  assert.equal(await change(), 'done');
  assert.equal(await change(), 'done');
  assert.deepEqual(await totals(), { ...before, periods: 9 });
  const filing = { previewId: stale.id, filedOn: '2025-04-20' };
  assert.equal(code(await fileReturn(server, null, mine, filing, recorder, {})), 'no_preview');

  const external = await markExternal(server, mine, '2024-05-31', recorder);
  assert.equal('taken' in external ? external.taken : code(external), 2);
  assert.equal((await offered()).fromRegistration, null);
  const back = changeFilingPeriod(server, mine, { ...asked, filingMonths: '6' }, by);
  assert.equal(code((await back)!), 'tax_from');

  const later = { filingMonths: '1', cycleEndMonth: '1', after: '2025-03-31', confirmed: true };
  assert.equal(code((await changeFilingPeriod(server, mine, { ...later, after: '2024-07-31' }, by))!), 'tax_booked');
  const refusedLater = (change: Partial<typeof later>) => refusal(changeFilingPeriod(server, mine, { ...later, ...change }, by));
  assert.equal(await refusedLater({ filingMonths: '2', cycleEndMonth: '3', after: '2025-05-31' }), 'tax_same');
  assert.equal(await refusedLater({ after: '2025-04-15' }), 'tax_from');
  const closes = (seq: number, column: 'to_date' | 'from_date') =>
    inTenant(`INSERT INTO book_closes (tenant_id, seq, ${column}, user_id) VALUES ('${mine}', ${seq}, '2025-04-30', '${user}')`);
  await closes(3, 'to_date');
  assert.equal(await refusedLater({}), 'books_closed');
  await closes(4, 'from_date');
  assert.deepEqual(await nextFilingPeriods(server, mine, later), {
    periods: [{ start: '2025-04-01', end: '2025-04-30' }, { start: '2025-05-01', end: '2025-05-31' }],
    due: '2025-05-28',
  });
  assert.equal((await offered()).last, null);
  assert.equal(await changeFilingPeriod(server, mine, later, by), undefined);
  assert.equal((await offered()).last, '2025-04-01');
  await closes(5, 'to_date');
  assert.equal(await refusal(takeBackFilingPeriod(server, mine, '2025-04-01', by)), 'books_closed');
  await closes(6, 'from_date');
  assert.equal(await takeBackFilingPeriod(server, mine, '2025-04-01', by), undefined);
  assert.equal(await takeBackFilingPeriod(server, mine, '2025-04-01', by), undefined);
  assert.equal((await offered()).last, null);
  assert.equal((await inTenant("SELECT FROM events WHERE action = 'tax_period_taken_back'")).length, 1);
});

test('a balance date and the filing periods it needs are saved together, and taken back together', async () => {
  mine = randomUUID();
  await opened();
  await book(await coded('2025-01-15', ['115.00'], 'standard_sale'));
  const user = randomUUID();
  await inTenant(`INSERT INTO users (tenant_id, id, name) VALUES ('${mine}', '${user}', 'Sam')`);
  const by = { by: { user }, now: who.now };
  const periods = async (...days: string[]) =>
    server.withTenant(mine, async (client) => {
      const found = await registration(client, mine);
      assert.ok(!('refused' in found));
      return days.map((day) => periodHolding(found, day));
    });
  const days = ['2025-05-15', '2025-06-30', '2025-07-01'];
  const before = await periods(...days);
  const asked = { month: 6, lastEnd: '2025-03-31', gst: { filingMonths: 2, confirmed: true }, approved: true };
  assert.equal(code(await planBalanceDate(server, mine, { month: 6, lastEnd: asked.lastEnd }, who.now)), 'tax_periods');
  assert.equal(code(await chooseBalanceDate(server, mine, asked, by)), 'done');
  assert.equal(code(await chooseBalanceDate(server, mine, asked, by)), 'done');
  assert.equal((await inTenant("SELECT FROM events WHERE action = 'tax_set'")).length, 2);
  const offered = await balanceDateChoice(server, mine, who.now);
  assert.ok(!('refused' in offered));
  assert.equal(offered.last?.withPeriods, true);
  assert.deepEqual(await periods(...days), [
    { start: '2025-04-01', end: '2025-06-30', due: '2025-07-28' },
    { start: '2025-04-01', end: '2025-06-30', due: '2025-07-28' },
    { start: '2025-07-01', end: '2025-08-31', due: '2025-09-28' },
  ]);
  assert.equal(((await periodChoice(server, mine, who.now)) as { last: unknown }).last, null);
  assert.equal(code((await takeBackFilingPeriod(server, mine, '2025-07-01', { by: user, now: who.now }))!), 'tax_joined');
  const later = { filingMonths: '1', cycleEndMonth: '6', after: '2025-08-31', confirmed: true };
  assert.equal(await changeFilingPeriod(server, mine, later, { by: user, now: who.now }), undefined);
  assert.equal(code((await takeBackBalanceDate(server, mine, '2025-04-01', by))!), 'tax_later');
  assert.equal(await takeBackFilingPeriod(server, mine, '2025-09-01', { by: user, now: who.now }), undefined);
  assert.equal(await takeBackBalanceDate(server, mine, '2025-04-01', by), undefined);
  assert.deepEqual(await periods(...days), before);
});

test('a first choice of balance date stores the periods from the day of registration', async () => {
  mine = randomUUID();
  await opened();
  const by = { by: { user: randomUUID() }, now: who.now };
  await inTenant(`INSERT INTO users (tenant_id, id, name) VALUES ('${mine}', '${by.by.user}', 'Sam')`);
  const gst = { filingMonths: 2, confirmed: true };
  assert.equal(code(await chooseBalanceDate(server, mine, { month: 6, gst, approved: false }, by)), 'done');
  assert.equal((await inTenant("SELECT FROM events WHERE action = 'tax_set'")).length, 2);
  const stored = await server.withTenant(mine, (client) => registration(client, mine));
  assert.ok(!('refused' in stored));
  assert.deepEqual(periodHolding(stored, '2024-05-15'), { start: '2024-05-01', end: '2024-06-30', due: '2024-07-28' });
});

test('money held is kept with its contact, and the account check counts a deposit its GST until it is undone', async () => {
  mine = randomUUID();
  await opened();
  for (const [account, role] of [['250', 'money_held'], ['830', 'tax_pending']]) {
    await inTenant("UPDATE accounts SET role = NULL WHERE role = '" + role + "'");
    await inTenant(`INSERT INTO accounts (tenant_id, id, code, name, type, role)
      VALUES ('${mine}', '${randomUUID()}', '${account}', 'x', 'liability', '${role}')`);
  }
  await inTenant("UPDATE accounts SET ledger_account_id = code WHERE code IN ('820', '830')");
  const line = randomUUID();
  await inTenant(`INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id)
    VALUES ('${mine}', '${line}', '${bank}', '${upload}')`);
  await inTenant(`INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency,
      description) VALUES ('${mine}', '${line}', '${bank}', 1, '2024-05-01', 16500, 'NZD', 'x')`);
  const parts = [
    { account: '250', amount: '115.00', held: 'deposit', tax: 'standard_sale' },
    { account: '250', amount: '50.00', held: 'money' },
  ];
  const unnamed = await saveCoding(server, mine, line, parts, recorder);
  assert.equal(code(unnamed), 'contact_needed');
  const saved = await saveCoding(server, mine, line, parts, recorder, { contact: { name: 'A Buyer' } });
  assert.ok('id' in saved, JSON.stringify(saved));
  await book(saved.id);
  assert.deepEqual(
    await inTenant(`SELECT h.kind, h.amount::int AS amount, c.name FROM money_held h
      JOIN bank_matches m ON m.tenant_id = h.tenant_id AND m.id = h.match_id
      JOIN contacts c ON c.tenant_id = m.tenant_id AND c.id = m.contact_id ORDER BY h.position`),
    [{ kind: 'deposit', amount: 11500, name: 'A Buyer' }, { kind: 'money', amount: 5000, name: 'A Buyer' }],
  );
  const pending = async () => {
    const found = await taxAccountCheck(server, ledger, mine, '2024-12-31');
    assert.ok(!('refused' in found), JSON.stringify(found));
    return [found.pending?.ledger.amount, found.pending?.deposits?.amount, found.pending?.difference.amount];
  };
  assert.deepEqual(await inTenant('SELECT FROM money_held', theirs), []);
  await assert.rejects(inTenant('UPDATE money_held SET amount = 1'), /permission denied/);
  await assert.rejects(inTenant('DELETE FROM money_held'), /permission denied/);
  assert.deepEqual(await pending(), ['-1500', '1500', '0']);
  const sameDay = await taxAccountCheck(server, ledger, mine, '2024-05-01');
  assert.ok(!('refused' in sameDay) && sameDay.pending, JSON.stringify(sameDay));
  assert.equal(sameDay.pending.deposits?.amount, '1500');
  const before = await taxAccountCheck(server, ledger, mine, '2024-04-30');
  assert.ok(!('refused' in before) && before.pending, JSON.stringify(before));
  assert.equal(before.pending.deposits, undefined);

  const [{ key }] = await inTenant(`SELECT external_id AS key FROM postings WHERE id = '${saved.id}'`);
  const user = randomUUID();
  await inTenant(`INSERT INTO users (tenant_id, id, name) VALUES ('${mine}', '${user}', 'Sam')`);
  const undone = await submitUndo(server, { tenant: mine, user, line, key });
  assert.ok(undone && 'undo' in undone, JSON.stringify(undone));
  const [reversal] = await inTenant(`SELECT id FROM postings WHERE reverses_posting_id = '${saved.id}'`);
  await book(reversal.id);
  const after = await taxAccountCheck(server, ledger, mine, '2099-12-31');
  assert.ok(!('refused' in after) && after.pending, JSON.stringify(after));
  assert.deepEqual([after.pending.ledger.amount, after.pending.deposits, after.pending.difference.amount], ['0', undefined, '0']);
  const chosen = await codingChoices(server, mine, line);
  assert.ok(chosen && !('refused' in chosen) && chosen.earlier, JSON.stringify(chosen));
  assert.equal(chosen.earlier.parts, undefined, 'money held is not filled in');
});

test('a bad debt taken back after its year is closed books on the first open day, and its payment counts GST when paid', async () => {
  mine = randomUUID();
  await opened();
  const [invoice, sold] = [randomUUID(), randomUUID()];
  for (const [account, type, role] of [['610', 'asset', 'receivable'], ['200', 'income', 'sales']]) {
    await inTenant(`INSERT INTO accounts (tenant_id, id, code, name, type, role)
      VALUES ('${mine}', '${randomUUID()}', '${account}', 'x', '${type}', '${role}')`);
  }
  await inTenant(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
    VALUES ('${mine}', '${invoice}', 'invoice', 'INV-9', 'Chris', '2024-05-01', 'NZD')`);
  await inTenant(`INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross)
    SELECT '${mine}', '${invoice}', 1, id, 10000, 1500, 11500 FROM accounts WHERE code = '200'`);
  await inTenant(`INSERT INTO tax_rows (tenant_id, id, document_id, registration_id, position, direction, code,
      supply_info, currency, net, tax, gross, home_net, home_tax, home_gross)
    SELECT tenant_id, '${randomUUID()}', '${invoice}', id, 1, 'sale', 'standard_sale', 'unknown', 'NZD',
      10000, 1500, 11500, 10000, 1500, 11500 FROM tax_registrations`);
  await inTenant(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date)
    VALUES ('${mine}', '${sold}', 'invoice', 'acc:test/${sold}', '2024-05-01')`);
  const settle = () => inTenant(`UPDATE postings SET state = 'booked', entry_id = id::text WHERE state = 'pending'`);
  await settle();
  const by = { by: { operator: 'tester' }, now: who.now };
  const writeOff = randomUUID();
  const asked = { id: writeOff, date: '2024-06-01', amount: 11500n, account: '400', reason: 'gave up hope of payment' };
  assert.equal(await writeOffDebt(server, mine, invoice, asked, by), 'saved');
  await settle();
  const filed = await previewed('2024-09-30');
  assert.equal(code(await fileReturn(server, null, mine, { previewId: filed.id, filedOn: '2025-04-20' }, recorder, {})), 'done');
  await settle();
  const figures = async () => (await inTenant(`SELECT * FROM tax_returns WHERE state = 'filed' ORDER BY period_end`));
  const before = await figures();

  const line = randomUUID();
  await inTenant(`INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id)
    VALUES ('${mine}', '${line}', '${bank}', '${upload}')`);
  await inTenant(`INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency,
      description) VALUES ('${mine}', '${line}', '${bank}', 1, '2025-04-15', 11500, 'NZD', 'x')`);
  const early = await saveCoding(server, mine, line, [{ document: invoice, amount: '115.00' }], recorder);
  assert.equal(code(early), 'paid_already');

  const of = { document: invoice, credit: writeOff };
  const owner = randomUUID();
  await inTenant(`INSERT INTO users (tenant_id, id, name) VALUES ('${mine}', '${owner}', 'Sam')`);
  await inTenant(`INSERT INTO book_closes (tenant_id, seq, to_date, user_id) VALUES ('${mine}', 1, '2025-03-31', '${owner}')`);
  const late = await lateFor({ database: server, ledger: null }, mine, '2025-04-01', assert.fail);
  const onOpenDay = { ...of, ...late };
  assert.deepEqual(await undoCredit(server, null, mine, 'invoice', onOpenDay, by), { id: writeOff });
  const reversed = await inTenant(`SELECT p.posting_date::text AS day, a.code, l.side, l.amount::int FROM postings p
    JOIN posting_lines l ON l.posting_id = p.id JOIN accounts a ON a.id = l.account_id
    WHERE p.kind = 'reversal' ORDER BY l.position`);
  assert.deepEqual(reversed.map(({ day, code, side, amount }) => `${day} ${side} ${code} ${amount}`),
    ['2025-04-01 credit 400 10000', '2025-04-01 credit GSTUNPAID 1500', '2025-04-01 debit 610 11500']);
  await settle();

  const paid = await saveCoding(server, mine, line, [{ document: invoice, amount: '115.00' }], recorder);
  assert.ok('id' in paid, JSON.stringify(paid));
  await settle();
  assert.deepEqual(await inTenant(`SELECT due_date::text AS day, gross::int, tax::int FROM tax_dues`),
    [{ day: '2025-04-15', gross: 11500, tax: 1500 }]);
  const next = await previewed('2025-09-30');
  assert.deepEqual(['5', '13', '15'].map((box) => next.boxes[box]!.amount), ['11500', '0', '1500']);
  assert.deepEqual(next.late, []);
  assert.deepEqual(await figures(), before);
});

test('a deposit counts its GST when received, and using it in a later period counts that sale once', async () => {
  mine = randomUUID();
  await opened();
  for (const [account, type, role] of [['250', 'liability', 'money_held'], ['830', 'liability', 'tax_pending'], ['610', 'asset', 'receivable'], ['200', 'income', 'sales'], ['490', 'expense', 'tax_rounding']]) {
    await inTenant(`UPDATE accounts SET role = NULL WHERE role = '${role}'`);
    await inTenant(`INSERT INTO accounts (tenant_id, id, code, name, type, role)
      VALUES ('${mine}', '${randomUUID()}', '${account}', 'x', '${type}', '${role}')
      ON CONFLICT (tenant_id, code) DO UPDATE SET role = '${role}'`);
  }
  const bookAll = async () => {
    for (const { id } of await inTenant("SELECT id FROM postings WHERE state <> 'booked'")) await book(id);
  };
  const line = randomUUID();
  await inTenant(`INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id)
    VALUES ('${mine}', '${line}', '${bank}', '${upload}')`);
  await inTenant(`INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency,
      description) VALUES ('${mine}', '${line}', '${bank}', 1, '2024-05-01', 11500, 'NZD', 'x')`);
  const parts = [{ account: '250', amount: '115.00', held: 'deposit', tax: 'standard_sale' }];
  const deposit = await saveCoding(server, mine, line, parts, recorder, { contact: { name: 'A Buyer' } });
  assert.ok('id' in deposit, JSON.stringify(deposit));
  await bookAll();
  const deposits = async () => {
    const found = await taxAccountCheck(server, ledger, mine, '2099-12-31');
    assert.ok(!('refused' in found), JSON.stringify(found));
    return found.pending?.deposits?.amount;
  };
  assert.equal(await deposits(), '1500');
  const first = await previewed('2024-09-30');
  assert.equal(first.boxes['5'].amount, '11500');
  const filed = await fileReturn(server, async () => {}, mine, { previewId: first.id, filedOn: '2025-04-20' }, recorder, {});
  assert.equal(code(filed), 'done');

  const invoice = randomUUID();
  const fields = readInvoiceFields({
    customer: 'A Buyer', date: '2024-10-15', currency: 'NZD',
    lines: [{ description: 'Work', amount: '18000', account: '200', taxCode: 'standard_sale' }],
  })!;
  await createInvoiceDraft(server, mine, invoice, fields, recorder);
  const approved = await approveInvoice(server, null, mine, { id: invoice, revision: 1 }, recorder);
  assert.ok('id' in approved, JSON.stringify(approved));
  await bookAll();
  const [{ id: from }] = await inTenant(`SELECT id FROM bank_matches WHERE posting_id = '${deposit.id}'`);
  const use = { id: randomUUID(), date: '2024-10-20', from, part: 1, amount: '11500' };
  const [{ id: document }] = await inTenant("SELECT id FROM documents WHERE kind = 'invoice'");
  const plan = await planHeldUse(server, mine, document, use, recorder);
  assert.ok(plan && 'tax' in plan, JSON.stringify(plan));
  assert.deepEqual(plan.tax.map(({ tax, gross }) => [tax.amount, gross.amount]), [['-1500', '-11500'], ['1500', '11500']]);
  assert.equal(plan.dueDay, '2024-10-20');
  const used = await useHeld(server, null, mine, document, use, recorder);
  assert.ok(used && 'id' in used, JSON.stringify(used));
  assert.deepEqual(await useHeld(server, null, mine, document, use, recorder), { id: use.id });
  const changed = await useHeld(server, null, mine, document, { ...use, amount: '100' }, recorder);
  assert.equal(code(changed!), 'payment_exists');
  const otherDay = await useHeld(server, null, mine, document, { ...use, date: '2024-10-21' }, recorder);
  assert.equal(code(otherDay!), 'payment_exists');
  await bookAll();
  assert.equal(await deposits(), undefined);
  const second = await previewed('2025-03-31');
  const about = `Money held, used on invoice ${approved.number}`;
  assert.deepEqual(second.lines.map(({ description, gross }) => [description, gross.amount]).sort(), [
    [about, '-11500'],
    [about, '11500'],
  ]);
  assert.equal(second.boxes['5'].amount, '0');

  const again = () => useHeld(server, null, mine, document, { ...use, id: randomUUID(), amount: '100' }, recorder);
  assert.equal(code((await again())!), 'outstanding');
  const takenBack = await undoRefund(server, null, mine, { document, payment: use.id }, recorder);
  assert.ok(takenBack && 'id' in takenBack, JSON.stringify(takenBack));
  assert.equal(code((await again())!), 'outstanding', 'the money stays used until the books have the reversal');
  await bookAll();
  assert.equal(await deposits(), '1500');
  assert.equal(code((await again())!), 'done');
});

test('a return recorded by mistake is withdrawn: kept, its rounding reversed, its entries free to record again', async () => {
  mine = randomUUID();
  await opened();
  await setRole(server, mine, { code: '490', role: 'tax_rounding' }, recorder);
  const user = randomUUID();
  await inTenant(`INSERT INTO users (tenant_id, id, name) VALUES ('${mine}', '${user}', 'Sam')`);
  const later = { ...recorder, now: new Date('2025-10-20T00:00:00Z') };
  const file = async (periodEnd: string, filedOn: string) => {
    const preview = await taxReturnPreview(server, mine, { periodEnd }, later.now);
    assert.ok('id' in preview, JSON.stringify(preview));
    const filed = await fileReturn(server, null, mine, { previewId: preview.id, filedOn }, later, {});
    assert.ok('id' in filed, JSON.stringify(filed));
    return filed.id;
  };
  const withdraw = async (id: string, late = {}) =>
    (await withdrawReturn(server, null, mine, id, { was: 'never_sent', reason: 'wrong day' }, { user, now: later.now }, late))!;
  const restated = () =>
    changeFilingPeriod(server, mine, { filingMonths: '2', cycleEndMonth: '3', after: 'registration', confirmed: true }, { by: user, now: later.now });
  const planned = () => planBalanceDate(server, mine, { month: 6, lastEnd: '2025-03-31', gst: { filingMonths: 2, confirmed: true } }, later.now);

  await book(await coded('2024-05-01', ['115.00'], 'standard_sale'));
  await book(await coded('2024-11-01', ['115.00']));
  await book(await coded('2025-05-01', ['10.00', '10.00', '10.00']));
  const first = await file('2024-09-30', '2025-04-20');
  assert.equal(code((await restated())!), 'tax_from');
  const middle = await file('2025-03-31', '2025-04-20');
  const second = await file('2025-09-30', '2025-10-20');
  assert.equal(code(await planned()), 'tax_booked');
  assert.equal(code(await withdraw(first)), 'later_return');
  assert.equal(code(await withdraw(second)), 'rounding_unsettled');
  const [rounding] = await inTenant("SELECT id FROM postings WHERE kind = 'return'");
  await book(rounding.id);

  assert.equal(code(await withdraw(second, { lockedThrough: '2025-09-30' })), 'period_locked');
  assert.equal(await withdrawReturn(server, null, theirs, second, { was: 'never_sent', reason: 'x' }, { user, now: later.now }, {}), undefined);
  assert.equal(code(await withdraw(second, { lockedThrough: '2025-09-30', bookOn: '2025-10-01' })), 'done');
  assert.equal(code(await withdraw(second)), 'withdrawn');
  assert.equal(code((await requestAmendment(server, mine, second, { dueIds: [randomUUID()], requestedOn: '2025-10-20' }, later))!), 'withdrawn');
  assert.deepEqual(
    await inTenant(`SELECT posting_date::text AS booked, true_date::text AS stands FROM postings WHERE reverses_posting_id = '${rounding.id}'`),
    [{ booked: '2025-10-01', stands: '2025-09-30' }],
  );
  assert.deepEqual(await inTenant(`SELECT FROM return_items WHERE return_id = '${second}' AND released_at IS NULL`), []);
  const listed = await taxReturns(server, mine);
  assert.ok('returns' in listed);
  assert.deepEqual(listed.returns.map(({ state, period }) => `${state} ${period.end}`), ['withdrawn 2025-09-30', 'filed 2025-03-31', 'filed 2024-09-30']);
  assert.deepEqual(listed.returns.map(({ was }) => was), ['never_sent', undefined, undefined]);
  assert.equal(listed.next?.end, '2025-09-30');
  assert.equal((await taxReturn(server, mine, second))?.lines.length, 3);
  assert.equal(code(await planned()), 'done');
  const [reversal] = await inTenant(`SELECT id FROM postings WHERE reverses_posting_id = '${rounding.id}'`);
  await book(reversal.id);

  const again = await file('2025-09-30', '2025-10-20');
  assert.deepEqual(await inTenant(`SELECT version FROM tax_returns WHERE id = '${again}'`), [{ version: 2 }]);
  const [redone] = await inTenant("SELECT id FROM postings WHERE kind = 'return' AND state = 'pending'");
  await book(redone.id);
  assert.equal(code(await withdraw(again)), 'done');
  const [undone] = await inTenant(`SELECT id FROM postings WHERE reverses_posting_id = '${redone.id}'`);
  await book(undone.id);
  assert.equal(code(await withdraw(middle)), 'done');
  assert.equal(code(await withdraw(first)), 'done');
  await assert.rejects(inTenant('DELETE FROM return_withdrawals'), /permission denied/);
  assert.equal(await restated(), undefined);

  await file('2024-05-31', '2025-10-20');
  await book(await coded('2024-05-02', ['23.00']));
  const july = await taxReturn(server, mine, await file('2024-07-31', '2025-10-20'));
  assert.deepEqual(july?.late.map(({ period, items }) => `${period.end} ${items.length}`), ['2024-05-31 1']);
});

test('a return with an amendment waiting is not withdrawn until it is declined, and a refused rounding is not booked for it', async () => {
  mine = randomUUID();
  await opened();
  await setRole(server, mine, { code: '490', role: 'tax_rounding' }, recorder);
  const user = randomUUID();
  await inTenant(`INSERT INTO users (tenant_id, id, name) VALUES ('${mine}', '${user}', 'Sam')`);
  const later = { ...recorder, now: new Date('2025-10-20T00:00:00Z') };
  await book(await coded('2024-05-01', ['10.00', '10.00', '10.00']));
  const preview = await previewed('2024-09-30');
  const filed = await fileReturn(server, null, mine, { previewId: preview.id, filedOn: '2025-04-20' }, later, {});
  assert.ok('id' in filed, JSON.stringify(filed));
  const [rounding] = await inTenant("SELECT id FROM postings WHERE kind = 'return'");
  await book(rounding.id);
  const withdraw = async (id = filed.id) =>
    (await withdrawReturn(server, null, mine, id, { was: 'never_sent', reason: 'x' }, { user, now: later.now }, {}))!;

  await book(await coded('2024-06-01', ['115.00']));
  const dues = await untakenDues(server, mine, filed.id);
  assert.ok(dues && 'items' in dues, JSON.stringify(dues));
  const asked = await requestAmendment(server, mine, filed.id, { dueIds: dues.items.map(({ id }) => id), requestedOn: '2025-05-01' }, later);
  assert.equal(code(asked!), 'done');
  assert.equal(code(await withdraw()), 'amended');
  const [request] = await inTenant("SELECT id FROM tax_returns WHERE state = 'requested'");
  const declined = await decideAmendment(server, null, mine, request.id, { outcome: 'declined', decidedOn: '2025-05-02' }, later, {});
  assert.equal(code(declined!), 'done');
  assert.equal(code(await withdraw()), 'done');
  const [reversal] = await inTenant(`SELECT id FROM postings WHERE reverses_posting_id = '${rounding.id}'`);
  await book(reversal.id);

  const chosen = await previewed('2024-09-30');
  const again = await fileReturn(server, null, mine, { previewId: chosen.id, filedOn: '2025-10-20' }, later, {});
  assert.ok('id' in again, JSON.stringify(again));
  const [refusedOne] = await inTenant("SELECT id FROM postings WHERE kind = 'return' AND state = 'pending'");
  await postingStore(server, mine).settle(refusedOne.id, { state: 'refused', refusal: 'PERIOD_LOCKED' });
  assert.equal(code(await withdraw(again.id)), 'done');
  assert.deepEqual(await inTenant(`SELECT note FROM refused_dealt WHERE posting_id = '${refusedOne.id}'`), [{ note: 'the return was withdrawn' }]);
  assert.equal((await server.withTenant(mine, (client) => listRefused(client, mine))).total, 0);
  assert.equal(code(await postRoundingAgain(server, mine, '2024-09-30', later, {})), 'no_posting');

  const last = await previewed('2024-09-30');
  const third = await fileReturn(server, null, mine, { previewId: last.id, filedOn: '2025-10-20' }, later, {});
  assert.ok('id' in third, JSON.stringify(third));
  await book(await coded('2024-07-01', ['115.00']));
  for (const { id } of await inTenant("SELECT id FROM postings WHERE state = 'pending'")) await book(id);
  const more = await untakenDues(server, mine, third.id);
  assert.ok(more && 'items' in more, JSON.stringify(more));
  const second = await requestAmendment(server, mine, third.id, { dueIds: more.items.map(({ id }) => id), requestedOn: '2025-10-20' }, later);
  assert.equal(code(second!), 'done', JSON.stringify(second));
  const [waiting] = await inTenant(`SELECT id FROM tax_returns x WHERE state = 'requested'
    AND NOT EXISTS (SELECT FROM return_decisions d WHERE d.return_id = x.id)`);
  await decideAmendment(server, null, mine, waiting.id, { outcome: 'accepted', decidedOn: '2025-10-20' }, later, {});
  assert.equal(code(await withdraw(third.id)), 'amended');
});

test('a period recorded as filed elsewhere after a withdrawal is still taken back, and the withdrawn return stays', async () => {
  mine = randomUUID();
  await opened();
  const user = randomUUID();
  await inTenant(`INSERT INTO users (tenant_id, id, name) VALUES ('${mine}', '${user}', 'Sam')`);
  await book(await coded('2024-05-01', ['115.00'], 'standard_sale'));
  const preview = await previewed('2024-09-30');
  const filed = await fileReturn(server, null, mine, { previewId: preview.id, filedOn: '2025-04-20' }, recorder, {});
  assert.ok('id' in filed, JSON.stringify(filed));
  const asked = { was: 'sent_differently', reason: 'filed on paper' } as const;
  assert.equal(code((await withdrawReturn(server, null, mine, filed.id, asked, { user, now: who.now }, {}))!), 'done');
  const listed = await taxReturns(server, mine);
  assert.ok('returns' in listed);
  assert.equal(listed.returns[0].was, 'sent_differently');
  const external = await markExternal(server, mine, '2024-09-30', recorder);
  assert.ok('taken' in external, JSON.stringify(external));
  assert.equal(external.taken, 1);
  assert.deepEqual(await takeBackElsewhere(server, mine, '2024-09-30', recorder), { returns: 1 });
  assert.deepEqual(await inTenant('SELECT id FROM tax_returns'), [{ id: filed.id }]);
});

test('money held given back from a bank line leaves the list, the return and the account check, until undone', async () => {
  mine = randomUUID();
  await opened();
  for (const [account, role] of [['250', 'money_held'], ['830', 'tax_pending']]) {
    await inTenant(`UPDATE accounts SET role = NULL WHERE role = '${role}'`);
    await inTenant(`INSERT INTO accounts (tenant_id, id, code, name, type, role)
      VALUES ('${mine}', '${randomUUID()}', '${account}', 'x', 'liability', '${role}')`);
  }
  const bankLine = async (day: string, amount: number) => {
    const line = randomUUID();
    await inTenant(`INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id)
      VALUES ('${mine}', '${line}', '${bank}', '${upload}')`);
    await inTenant(`INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency,
        description) VALUES ('${mine}', '${line}', '${bank}', 1, '${day}', ${amount}, 'NZD', 'x')`);
    return line;
  };
  const buyer = { contact: { name: 'A Buyer' } };
  const received = await bankLine('2024-05-01', 11500);
  const deposit = await saveCoding(server, mine, received,
    [{ account: '250', amount: '115.00', held: 'deposit', tax: 'standard_sale' }], recorder, buyer);
  assert.ok('id' in deposit, JSON.stringify(deposit));
  await book(deposit.id);
  const [{ from }] = await inTenant(`SELECT id AS from FROM bank_matches WHERE posting_id = '${deposit.id}'`);
  const paidOut = await bankLine('2024-10-20', -4600);
  const parts = [{ account: '250', amount: '-46.00', from, fromPart: '1' }];
  assert.equal(code(await saveCoding(server, mine, paidOut, parts, recorder)), 'contact_needed');
  const given = await saveCoding(server, mine, paidOut, parts, recorder, buyer);
  assert.ok('id' in given, JSON.stringify(given));
  await book(given.id);
  const deposits = async () => {
    const found = await taxAccountCheck(server, ledger, mine, '2099-12-31');
    assert.ok(!('refused' in found), JSON.stringify(found));
    return found.pending?.deposits?.amount;
  };
  assert.equal(await deposits(), '900');
  assert.equal((await previewed('2025-03-31')).boxes['5'].amount, '-4600');
  const again = await bankLine('2024-10-21', -6901);
  const tooMuch = await saveCoding(server, mine, again, [{ ...parts[0], amount: '-69.01' }], recorder, buyer);
  assert.equal(code(tooMuch), 'outstanding');
  const half = { ...parts[0], amount: '-34.50' };
  assert.equal(code(await saveCoding(server, mine, again, [half, half], recorder, buyer)), 'twice');

  const user = randomUUID();
  await inTenant(`INSERT INTO users (tenant_id, id, name) VALUES ('${mine}', '${user}', 'Sam')`);
  const undo = async (line: string, posting: string) => {
    const [{ key }] = await inTenant(`SELECT external_id AS key FROM postings WHERE id = '${posting}'`);
    return submitUndo(server, { tenant: mine, user, line, key });
  };
  assert.equal(code((await undo(received, deposit.id))!), 'used');
  const undone = await undo(paidOut, given.id);
  assert.ok(undone && 'undo' in undone, JSON.stringify(undone));
  const [reversal] = await inTenant(`SELECT id FROM postings WHERE reverses_posting_id = '${given.id}'`);
  await book(reversal.id);
  assert.equal(await deposits(), '1500');
  const whole = await saveCoding(server, mine, await bankLine('2024-10-22', -11500), [{ ...parts[0], amount: '-115.00' }], recorder, buyer);
  assert.ok('id' in whole, JSON.stringify(whole));
  await book(whole.id);
  assert.equal(await deposits(), undefined);
});
