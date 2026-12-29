import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { status as grpc } from '@grpc/grpc-js';
import pg from 'pg';
import { digestOf } from '../../../../libs/assistant-access/src/store.ts';
import { gate } from '../../../../libs/signin/src/web/limits.ts';
import { withdraw } from '../../src/assistants/connections.ts';
import { confirmProposal, rejectProposal, type Confirming } from '../../src/assistants/deciding.ts';
import { assistantStore } from '../../src/assistants/store.ts';
import { mostProposals, prepareProposal, proposalDays } from '../../src/assistants/proposals.ts';
import { waitingProposals } from '../../src/assistants/waiting.ts';
import { addUser, disableUser, type Issued } from '../../src/users/users.ts';
import { bankAccounts } from '../../src/bank/accounts.ts';
import { codingChoices } from '../../src/bank/choices.ts';
import { saveCoding } from '../../src/bank/coding.ts';
import { lineCoding, planCodingUndo, shownPlan, submitCoding, submitUndo } from '../../src/bank/submit-coding.ts';
import { markLine, removeUpload } from '../../src/bank/lines.ts';
import { bankUploadList } from '../../src/bank/uploads.ts';
import { linePage } from '../../src/bank/views.ts';
import { bookJournal, journalChoices, journalDetail, journalKey, readJournals } from '../../src/books/journal.ts';
import { saveOpening } from '../../src/books/opening-balances.ts';
import { planJournal, planUndo, submitJournal, undoJournal } from '../../src/books/submit-journal.ts';
import { planReversal, saveReversal } from '../../src/books/reversal.ts';
import { listItems, openList, removeItem } from '../../src/documents/open-items.ts';
import { exit, run, type Host } from '../../src/commands.ts';
import { dated, menuFigures } from '../../src/menu/figures.ts';
import { listRefused } from '../../src/menu/refused.ts';
import { keyOf } from '../../src/invoices/booking.ts';
import { partiesOfEntries, partyTotals } from '../../src/reports/party-totals.ts';
import { cashMonths, openingEntries, reversalEntries } from '../../src/reports/cash-months.ts';
import { Database } from '../../src/database/database.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';
import type { Ledger } from '../../src/ledger.ts';
import { postingStore } from '../../src/outbox/store.ts';
import { rejected } from '../../src/web/errors.ts';
import { snapshot } from '../../src/reports/everything.ts';
import { addAccount } from '../../src/books/own-account.ts';
import { reportLineAccounts, setReportLine } from '../../src/reports/lines.ts';
import { addBankAccount, type NewBankAccount } from '../../src/bank/accounts.ts';
import { setRole } from '../../src/tax/roles.ts';
import { documentDetail, documentList } from '../../src/documents/pages.ts';
import { openOn } from '../../src/reports/owed.ts';
import { profitAndLoss } from '../../src/reports/profit-and-loss.ts';
import { accountLines, postedByEntry, trialBalance } from '../../src/reports/reports.ts';
import type { Reads } from '../../src/reports/trial-balance.ts';
import { setBalanceDate } from '../../src/books/balance-date.ts';
import { taxReturns } from '../../src/tax/filing.ts';
import { taxReturnPreview } from '../../src/tax/returns.ts';
import { setTax } from '../../src/tax/settings.ts';
import { likelyTwice } from '../../src/documents/likely.ts';
import { approveDraft, planApproval } from '../../src/documents/approve.ts';
import { createDraft, readFields } from '../../src/documents/drafts.ts';
import { voidDocument } from '../../src/documents/void.ts';
import { lateRows } from '../../src/reports/booked-later.ts';
import { causeLinks } from '../../src/compare/answer.ts';
import { missingReasons, seenReasons } from '../../src/compare/reasons.ts';
import { keepDelivery } from '../../src/invoices/store.ts';
import { asTheLedger } from '../ledger-refusals.ts';
import { entries } from '../zip-entries.ts';

const name = `test_${randomUUID().replaceAll('-', '')}`;
const at = (user: string, database = name) => ({ connectionString: `postgres://${user}@postgres:5432/${database}` });
const [mine, theirs, line, upload] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
const who = { by: { operator: 'tester' }, now: new Date(), maxAgeDays: 4 };
const parts = [{ account: '400', amount: '-115.00', tax: 'standard_purchase', supplyInfo: 'held' }];
const given = { from: '2024-04-01', basis: 'payments', filingMonths: '6', cycleEndMonth: '3' };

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

const inTenant = (text: string, tenant = mine) =>
  server.withTenant(tenant, async (client) => (await client.query(text)).rows);

const code = () => saveCoding(server, mine, line, parts, who);

async function saved() {
  const result = await code();
  assert.ok('id' in result, JSON.stringify(result));
  return result;
}

const settle = (id: string, state: 'booked' | 'refused') =>
  postingStore(server, mine).settle(id, state === 'booked' ? { state, entryId: id } : { state, refusal: 'PERIOD_LOCKED' });

const refusedList = async (tenant = mine) =>
  (await server.withTenant(tenant, (client) => listRefused(client, tenant))).bookings;

const reads = asTheLedger({ getTrialBalance: async () => ({ rows: [], final: false, locked_through: '' }) }) as unknown as Reads;

async function unbooked() {
  const report = await trialBalance(server, reads, mine, '2025-12-31');
  assert.ok('unsettled' in report);
  return report.unsettled.postings.map(({ key, state }) => `${key} ${state}`);
}

before(async () => {
  await connected('postgres', (client) => client.query(`CREATE DATABASE ${name} OWNER accounting_migrator`), 'postgres');
  await connected('accounting_migrator', (client) => migrate(client, loadMigrations()));
  server = new Database(new pg.Pool(at('accounting_server')));
  const [bank, bankAccount] = [randomUUID(), randomUUID()];
  await inTenant(`INSERT INTO books VALUES ('${mine}', 'ledger', 'NZ', 'NZD', 'Pacific/Auckland')`);
  await inTenant(`INSERT INTO balance_dates (tenant_id, starts_on, month) VALUES ('${mine}', '1900-01-01', 3)`);
  for (const [id, account, type, role] of [
    [bank, '100', 'asset', 'NULL'],
    [randomUUID(), '400', 'expense', 'NULL'],
    [randomUUID(), '820', 'liability', "'tax'"],
  ]) {
    await inTenant(`INSERT INTO accounts (tenant_id, id, code, name, type, role)
      VALUES ('${mine}', '${id}', '${account}', 'x', '${type}', ${role})`);
  }
  await inTenant(`INSERT INTO bank_accounts (tenant_id, id, account_id, label, currency, first_date, mapping)
    VALUES ('${mine}', '${bankAccount}', '${bank}', 'x', 'NZD', '2024-04-01', '{}')`);
  await inTenant(`INSERT INTO bank_uploads (tenant_id, id, bank_account_id, source, file_sha256)
    VALUES ('${mine}', '${upload}', '${bankAccount}', 'file', sha256('x'))`);
  await inTenant(`INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id)
    VALUES ('${mine}', '${line}', '${bankAccount}', '${upload}')`);
  await inTenant(`INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency,
      description) VALUES ('${mine}', '${line}', '${bankAccount}', 1, '2025-05-01', -11500, 'NZD', 'x')`);
  assert.equal(await setTax(server, mine, given, { by: 'tester', now: new Date() }), true);
});

after(async () => {
  await server.close();
  await connected('postgres', (client) => client.query(`DROP DATABASE ${name}`), 'postgres');
});

test('a line the feed holds is not coded', async () => {
  const held = randomUUID();
  await inTenant(`INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id, held)
    SELECT tenant_id, '${held}', bank_account_id, upload_id, true FROM bank_lines WHERE id = '${line}'`);
  await inTenant(`INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency,
      description) SELECT tenant_id, '${held}', bank_account_id, 1, line_date, amount, currency, description
      FROM bank_line_versions WHERE line_id = '${line}'`);
  const result = await saveCoding(server, mine, held, parts, who);
  assert.equal('refused' in result && result.refused[0].code, 'held');
});

test('a line has one live match, ended only by a refused posting or a booked reversal', async () => {
  const foreign = await saveCoding(server, theirs, line, parts, who);
  assert.equal('refused' in foreign && foreign.refused[0].code, 'no_line');

  const first = await Promise.all([code(), code()]);
  assert.deepEqual(first.map((result) => ('id' in result ? 'saved' : result.refused[0].code)).sort(), ['coded', 'saved']);
  const refusedOne = first.find((result) => 'id' in result) as { id: string; key: string };

  const early = await setTax(server, mine, { ...given, from: '2025-04-01', filingMonths: '1' }, { by: 'tester', now: new Date() });
  assert.equal(typeof early !== 'boolean' && early.refused[0].code, 'tax_booked');
  const moved = await setBalanceDate(server, mine, { from: '2024-04-01', month: '4' }, { by: 'tester', now: new Date() });
  assert.equal('refused' in moved && moved.refused[0].code, 'tax_booked');
  const counted = async () => (await bankUploadList(server, mine, (await bankAccounts(server, mine))[0].id)).uploads.find((entry) => entry.id === upload)!.coded;
  assert.equal(await counted(), 1);
  const kept = await removeUpload(server, mine, upload, { operator: 'test' });
  assert.equal(typeof kept !== 'number' && kept.refused[0].code, 'coded');
  assert.equal((await markLine(server, mine, line, 'no', { operator: 'test' }))?.refused[0].code, 'coded');
  await assert.rejects(inTenant('UPDATE bank_lines SET removed_at = now()'), /coded line/);
  await assert.rejects(inTenant('UPDATE bank_matches SET released_at = now()'), /a match ends only/);
  assert.deepEqual(await inTenant('SELECT FROM bank_matches', theirs), []);
  assert.deepEqual(await inTenant('SELECT FROM tax_dues', theirs), []);

  await settle(refusedOne.id, 'refused');
  assert.deepEqual(await unbooked(), [`${refusedOne.key} refused`]);
  const lines = (await refusedList()).map(({ posting, ...line }) => line);
  assert.deepEqual(lines, [{ key: refusedOne.key, date: '2025-05-01', what: 'Bank line: x', state: 'refused',
    amounts: [{ total: { amount: '11500', currency: 'NZD' }, decimals: 2 }],
    reason: 'The ledger did not take it: the period is closed.', action: 'Code the bank line again.' }]);
  assert.deepEqual(await refusedList(theirs), []);
  await markLine(server, mine, line, 'not ours', { operator: 'test' });
  assert.deepEqual(await refusedList(), []);
  await markLine(server, mine, line, null, { operator: 'test' });
  const second = await saved();
  assert.deepEqual(await refusedList(), []);
  assert.equal(second.key, `acc:bank/${line}/2`);
  const warned = async (date: string, gross = 11500n, currency = 'NZD', tenant = mine) => {
    const bill = { party: 'x', date, currency, lines: [{ gross }] };
    return (await server.withTenant(tenant, (client) => likelyTwice(client, tenant, bill))).map(({ value }) => value);
  };
  assert.deepEqual(await Promise.all(['2025-01-31', '2025-05-15'].map((date) => warned(date))), [[line], [line]]);
  assert.deepEqual(await Promise.all(['2025-01-30', '2025-05-16'].map((date) => warned(date))), [[], []]);
  const others = [warned('2025-05-01', 11400n), warned('2025-05-01', 11500n, 'AUD'), warned('2025-05-01', 11500n, 'NZD', theirs)];
  assert.deepEqual(await Promise.all(others), [[], [], []]);
  assert.deepEqual(await unbooked(), [`${second.key} pending`]);
  await settle(second.id, 'booked');

  const original = await planReversal(server, mine, second.key);
  assert.ok('kind' in original);
  await settle((await saveReversal(server, mine, original)) as string, 'refused');
  const reversal = (await saveReversal(server, mine, original)) as string;
  assert.deepEqual(await unbooked(), [`${second.key}/void pending`]);
  assert.equal(((await code()) as { refused: { code: string }[] }).refused[0].code, 'coded');
  await settle(reversal, 'booked');
  assert.equal(await counted(), 0);
  const due = (posting: string) =>
    inTenant(`SELECT concat_ws(' ', net, tax, gross, home_net, home_tax, home_gross) AS amounts FROM tax_dues
      WHERE posting_id = '${posting}'`);
  assert.deepEqual(await due(second.id), [{ amounts: '10000 1500 11500 10000 1500 11500' }]);
  assert.deepEqual(await due(reversal), [{ amounts: '-10000 -1500 -11500 -10000 -1500 -11500' }]);
  assert.equal((await saved()).key, `acc:bank/${line}/3`);

  await assert.rejects(inTenant('UPDATE tax_dues SET tax = 0'), /permission denied/);
});

const accepts = async () => randomUUID();
const denied = async () => Promise.reject(Object.assign(new Error('denied'), { code: grpc.PERMISSION_DENIED }));
const locked = async () => Promise.reject(Object.assign(new Error('locked'), { code: grpc.FAILED_PRECONDITION }));

async function command(words: string, input = '', appendEntry: () => Promise<string> = accepts): Promise<[number, string]> {
  const lines: string[] = [];
  const output = { say: (text: string) => lines.push(text), warn: (text: string) => lines.push(text) };
  const ledger = {
    createAccount: async () => randomUUID(),
    appendEntry,
    close: () => {},
  } as unknown as Ledger;
  const host: Host = {
    open: async () => ({ database: new Database(new pg.Pool(at('accounting_server'))), ledger }),
    input: async () => Buffer.from(input),
    serve: () => Promise.reject(new Error('must not serve')),
    listen: () => Promise.reject(new Error('must not listen')),
    stopSignal: () => AbortSignal.abort(),
  };
  const status = await run([...words.split(' '), '--tenant', mine], {}, output, host);
  return [status, lines.join('\n')];
}

test('a report line is kept for an account, and the profit and loss asks the books as they are', async () => {
  const choose = (line: string | null) =>
    setReportLine(server, mine, { code: '400', line }, { by: { operator: 'tester' }, now: new Date() });
  const refusedLine = await choose('sales');
  assert.equal('refused' in refusedLine && refusedLine.refused[0].code, 'report_line');
  assert.deepEqual(await choose('purchases'), { changed: true });
  assert.deepEqual(await choose('purchases'), { changed: false });
  const listed = await reportLineAccounts(server, mine);
  assert.ok('accounts' in listed);
  assert.equal(listed.banked, true);
  assert.deepEqual(
    listed.accounts.map(({ code, line, chosen, given, suggested }) => [code, line, chosen, given, suggested]),
    [['100', 'bank', false, true, null], ['400', 'purchases', true, false, null], ['820', 'tax_payable', false, true, null], ['GSTUNPAID', 'tax_unpaid_credit', false, true, null]],
  );
  const theirChoice = await setReportLine(server, theirs, { code: '400', line: null }, { by: { operator: 'tester' }, now: new Date() });
  assert.equal('refused' in theirChoice && theirChoice.refused[0].code, 'no_books');
  await inTenant(`UPDATE accounts SET ledger_account_id = 'ledger-400' WHERE code = '400'`);
  const row = { account_id: 'ledger-400', external_id: 'k', currency: 'NZD', debits: '700', credits: '0' };
  const booked = asTheLedger({
    getTrialBalance: async (_: string, __: string, date: string) => ({
      rows: date < '2025-04-01' ? [] : [row],
      final: false,
      locked_through: '',
    }),
  }) as unknown as Reads;
  const report = await profitAndLoss(server, booked, mine, { range: { from: '2025-04-01', to: '2025-12-31' }, compare: true, now: new Date() });
  assert.ok('netProfit' in report);
  assert.equal(report.netProfit.amount.amount, '-700');
  assert.deepEqual(report.sections[1].lines.map(({ key }) => key), ['purchases']);
  await assert.rejects(inTenant(`UPDATE accounts SET report_line = 'Bad-Line' WHERE code = '400'`), /report_line_check/);
  await server.withTenant(mine, async (client) => {
    const posting = randomUUID();
    await client.query(
      `INSERT INTO postings (tenant_id, id, kind, external_id, posting_date)
       VALUES ($1, $2, 'opening', 'acc:opening/1', '2025-09-30')`,
      [mine, posting],
    );
    await client.query(
      `INSERT INTO posting_lines (tenant_id, posting_id, position, account_id, side, amount, currency)
       SELECT tenant_id, $2, row_number() OVER (ORDER BY code), id,
         CASE code WHEN '100' THEN 'debit' ELSE 'credit' END, 100, 'NZD'
       FROM accounts WHERE tenant_id = $1 AND code IN ('100', '400')`,
      [mine, posting],
    );
  });
  const split = await profitAndLoss(server, booked, mine, { range: { from: '2025-10-01', to: '2025-12-31' }, compare: true, now: new Date() });
  assert.equal('comparedWith' in split && split.comparedWith, null);
  const within = await profitAndLoss(server, booked, mine, { range: { from: '2025-07-01', to: '2025-12-31' }, compare: false, now: new Date() });
  assert.equal('refused' in within && within.refused[0].code, 'opening_split');
  await inTenant(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date, reverses_posting_id)
    SELECT tenant_id, gen_random_uuid(), 'reversal', 'acc:opening/1/reversal', posting_date, id
    FROM postings WHERE tenant_id = '${mine}' AND external_id = 'acc:opening/1'`);
  const reversing = await profitAndLoss(server, booked, mine, { range: { from: '2025-07-01', to: '2025-12-31' }, compare: false, now: new Date() });
  assert.equal('refused' in reversing && reversing.refused[0].code, 'opening_split');
  await inTenant(`UPDATE postings SET state = 'booked', entry_id = 'entry-r' WHERE external_id = 'acc:opening/1/reversal'`);
  const reversed = await profitAndLoss(server, booked, mine, { range: { from: '2025-07-01', to: '2025-12-31' }, compare: false, now: new Date() });
  assert.ok('netProfit' in reversed);
});

test('bank code and bank undo show first, book with --book and record who did it', async () => {
  const other = randomUUID();
  await inTenant(`INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id)
    SELECT tenant_id, '${other}', bank_account_id, upload_id FROM bank_lines WHERE id = '${line}'`);
  await inTenant(`INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency,
      description) SELECT tenant_id, '${other}', bank_account_id, 1, line_date, amount, currency, description
      FROM bank_line_versions WHERE line_id = '${line}'`);
  const code = `bank code --line ${other}`;
  const undo = `bank undo --line ${other}`;
  const given = JSON.stringify(parts);

  const [shown, preview] = await command(code, given);
  assert.equal(shown, exit.done);
  assert.match(preview, /credit 100 115\.00\ndebit 400 100\.00\ndebit 820 15\.00/);
  assert.match((await command(undo))[1], /there is no coded line/);

  assert.equal((await command(`${code} --book --by someone`, given))[0], exit.done);
  assert.match((await command(code, given))[1], /\(booked\): undo it first/);
  const returned = await taxReturnPreview(server, mine, { periodEnd: '2025-09-30' }, who.now);
  assert.ok('boxes' in returned, JSON.stringify(returned));
  assert.equal(returned.lines.find(({ bankLineId }) => bankLineId === other)?.description, 'x');
  assert.deepEqual([returned.boxes['11'].amount, returned.toPay.amount, returned.uncodedLines], ['23000', '-3000', 1]);
  const later = () => taxReturnPreview(server, mine, { periodEnd: '2026-03-31' }, who.now);
  const unfiled = async () => {
    const found = await later();
    assert.ok('boxes' in found, JSON.stringify(found));
    return [found.unfiled.count, found.unfiled.items.length, found.lines.length, found.boxes['11'].amount];
  };
  assert.deepEqual(await unfiled(), [2, 2, 0, '0']);
  assert.match((await command('bank lines --account 100'))[1], new RegExp(`${other} .*\\[coded: acc:bank/${other}/1 booked]`));
  const state = async () => (await lineCoding(server, mine, other))?.coding?.state;
  assert.equal(await state(), 'booked');
  assert.match((await command(undo))[1], /undo of acc:bank.*nothing is written/s);
  assert.equal((await command(`${undo} --book --by someone`))[0], exit.done);
  assert.equal(await state(), undefined);
  const after = await taxReturnPreview(server, mine, { periodEnd: '2025-09-30' }, who.now);
  assert.ok('boxes' in after, JSON.stringify(after));
  assert.equal(after.lines.filter(({ bankLineId }) => bankLineId === other).length, 0);
  assert.equal(after.uncodedLines, returned.uncodedLines + 1);
  assert.deepEqual(await unfiled(), [1, 1, 0, '0']);
  assert.match((await command(undo))[1], /there is no coded line/);

  assert.ok('id' in (await saveCoding(server, mine, other, parts, who)));
  assert.match((await command(code, given))[1], /\(pending\): send it with outbox deliver/);
  const [unsent, cause] = await command(`${undo} --book`, '', denied);
  assert.equal(unsent, exit.failed);
  assert.match(cause, /pending denied/);
  const [freed, why] = await command(`${undo} --book`, '', locked);
  assert.equal(freed, exit.failed);
  assert.match(why, /refused FAILED_PRECONDITION/);
  assert.match(why, /the ledger refused the posting/);
  assert.equal(await state(), 'refused');
  const [{ account }] = await inTenant(`SELECT bank_account_id AS account FROM bank_lines WHERE id = '${other}'`);
  const listed = (await linePage(server, mine, account, undefined, true))!.lines.find(({ id }) => id === other);
  assert.equal(listed?.coding, null);

  const events = await inTenant(`SELECT action, operator FROM events WHERE subject = '${other}' ORDER BY action, operator`);
  const actions = events.map(({ action, operator }) => `${action} ${operator}`);
  assert.deepEqual(actions, ['coded someone', 'coded tester', 'undone someone']);
});

test('a line that pays a bill stores what it paid and what fell due, until it is undone', async () => {
  const [paying, document] = [randomUUID(), randomUUID()];
  await inTenant("UPDATE accounts SET role = NULL WHERE role = 'tax_pending'");
  for (const [code, role] of [
    ['800', 'payable'],
    ['830', 'tax_pending'],
  ]) {
    await inTenant(`INSERT INTO accounts (tenant_id, id, code, name, type, role)
      VALUES ('${mine}', '${randomUUID()}', '${code}', 'x', 'liability', '${role}')`);
  }
  await inTenant(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
    VALUES ('${mine}', '${document}', 'bill', '1', 'Someone', '2025-03-01', 'NZD')`);
  await inTenant(`INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross)
    SELECT tenant_id, '${document}', 1, id, 10000, 1500, 11500 FROM accounts WHERE code = '400'`);
  await inTenant(`INSERT INTO tax_rows (tenant_id, id, document_id, registration_id, position, direction, code,
      supply_info, currency, net, tax, gross, home_net, home_tax, home_gross)
    SELECT tenant_id, gen_random_uuid(), '${document}', id, 1, 'purchase', 'standard_purchase', 'unknown', 'NZD',
      10000, 1500, 11500, 10000, 1500, 11500 FROM tax_registrations`);
  const moneyOut = async (id: string, amount: number, date = '2025-05-02') => {
    await inTenant(`INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id)
      SELECT tenant_id, '${id}', bank_account_id, upload_id FROM bank_lines WHERE id = '${line}'`);
    await inTenant(`INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount,
        currency, description) SELECT tenant_id, id, bank_account_id, 1, '${date}', ${amount}, 'NZD', 'y'
      FROM bank_lines WHERE id = '${id}'`);
  };
  await moneyOut(paying, -4600);
  const exact = randomUUID();
  await inTenant(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
    VALUES ('${mine}', '${exact}', 'bill', '9', 'Exact', '2025-04-01', 'NZD')`);
  await inTenant(`INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross)
    SELECT tenant_id, '${exact}', 1, id, 4600, 0, 4600 FROM accounts WHERE code = '400'`);
  const dollars = randomUUID();
  await inTenant(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
    VALUES ('${mine}', '${dollars}', 'bill', 'US1', 'Abroad', '2025-04-01', 'USD')`);
  await inTenant(`INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross)
    SELECT tenant_id, '${dollars}', 1, id, 4600, 0, 4600 FROM accounts WHERE code = '400'`);
  const choices = async (of: string = paying) => {
    const found = await codingChoices(server, mine, of);
    assert.ok(found && !('refused' in found), JSON.stringify(found));
    return found;
  };
  const offered = await choices();
  assert.deepEqual(
    [offered.registered, offered.accounts.map(({ code }) => code), offered.documents.map(({ number }) => number)],
    [true, ['400', '820', 'GSTUNPAID'], ['9', '1']],
  );
  assert.deepEqual(offered.documents[1].outstanding, { amount: '11500', currency: 'NZD' });
  assert.deepEqual(offered.foreignDocuments?.map(({ number, outstanding }) => [number, outstanding]), [['US1', { amount: '4600', currency: 'USD' }]]);
  assert.equal(await codingChoices(server, theirs, paying), undefined);
  await inTenant(`UPDATE documents SET removed_at = now() WHERE id = '${exact}'`);
  const [received, before] = [randomUUID(), randomUUID()];
  await moneyOut(received, 4600);
  assert.deepEqual((await choices(received)).documents, []);
  assert.equal((await choices(received)).foreignDocuments, undefined);
  const sold = randomUUID();
  await inTenant(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
    VALUES ('${mine}', '${sold}', 'invoice', 'US2', 'Abroad', '2025-04-01', 'USD')`);
  await inTenant(`INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross)
    SELECT tenant_id, '${sold}', 1, id, 500, 0, 500 FROM accounts WHERE code = '400'`);
  const offeredAbroad = async (of: string) => (await choices(of)).foreignDocuments?.map(({ number }) => number);
  assert.deepEqual([await offeredAbroad(received), await offeredAbroad(paying)], [['US2'], ['US1']]);
  const inUsd = randomUUID();
  await inTenant(`INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id)
    SELECT tenant_id, '${inUsd}', bank_account_id, upload_id FROM bank_lines WHERE id = '${received}'`);
  await inTenant(`INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency,
      description) SELECT tenant_id, '${inUsd}', bank_account_id, 1, line_date, amount, 'USD', 'x'
      FROM bank_line_versions WHERE line_id = '${received}'`);
  const dollarLine = await choices(inUsd);
  assert.deepEqual([dollarLine.documents.map(({ number }) => number), dollarLine.foreignDocuments], [['US2'], undefined]);
  const [overpaid, excess] = [randomUUID(), randomUUID()];
  await inTenant(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date)
    VALUES ('${mine}', '${overpaid}', 'credit', 'acc:credit/test/2', '2025-04-02')`);
  await inTenant(`INSERT INTO credit_notes (tenant_id, id, document_id, posting_id, number, credit_date, reason)
    VALUES ('${mine}', '${excess}', '${sold}', '${overpaid}', 'CN-US2', '2025-04-02', 'x')`);
  await inTenant(`INSERT INTO credit_lines (tenant_id, credit_id, document_id, position, net, tax, gross)
    VALUES ('${mine}', '${excess}', '${sold}', 1, 600, 0, 600)`);
  assert.deepEqual([await offeredAbroad(received), await offeredAbroad(paying)], [undefined, ['US1']]);
  const invoice = randomUUID();
  await inTenant(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
    VALUES ('${mine}', '${invoice}', 'invoice', '7', 'Buyer', '2025-04-01', 'NZD')`);
  await inTenant(`INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross)
    SELECT tenant_id, '${invoice}', 1, id, 4600, 0, 4600 FROM accounts WHERE code = '400'`);
  const sent = randomUUID();
  await inTenant(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency, source_id)
    VALUES ('${mine}', '${sent}', 'invoice', '8', 'Buyer', '2025-04-01', 'NZD', 's1')`);
  await inTenant(`INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross)
    SELECT tenant_id, '${sent}', 1, id, 4600, 0, 4600 FROM accounts WHERE code = '400'`);
  const incoming = await choices(received);
  assert.deepEqual(incoming.documents.map(({ kind, number }) => [kind, number]), [['invoice', '7']]);
  assert.deepEqual(incoming.billed, [{ id: sent, number: '8', party: 'Buyer', total: { amount: '4600', currency: 'NZD' } }]);
  assert.deepEqual((await choices(paying)).billed, incoming.billed);
  assert.equal((await choices(inUsd)).billed, undefined);
  const later = randomUUID();
  await inTenant(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency, source_id)
    VALUES ('${mine}', '${later}', 'invoice', '9', 'Buyer', '2025-05-01', 'NZD', 's2')`);
  await inTenant(`INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross)
    SELECT tenant_id, '${later}', 1, id, 100, 0, 100 FROM accounts WHERE code = '400'`);
  assert.deepEqual((await choices(received)).billed?.map(({ number }) => number), ['8', '9']);
  const named = randomUUID();
  await inTenant(`INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id)
    SELECT tenant_id, '${named}', bank_account_id, upload_id FROM bank_lines WHERE id = '${received}'`);
  await inTenant(`INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency,
      description) SELECT tenant_id, '${named}', bank_account_id, 1, line_date, amount, currency, 'paid 9'
      FROM bank_line_versions WHERE line_id = '${received}'`);
  assert.deepEqual((await choices(named)).billed?.map(({ number }) => number), ['9', '8']);
  const abroad = randomUUID();
  await inTenant(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency, source_id)
    VALUES ('${mine}', '${abroad}', 'invoice', 'US3', 'Abroad', '2025-01-01', 'USD', 's3')`);
  await inTenant(`INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross)
    SELECT tenant_id, '${abroad}', 1, id, 300, 0, 300 FROM accounts WHERE code = '400'`);
  assert.deepEqual((await choices(received)).billed?.map(({ number }) => number), ['8', '9', 'US3']);
  assert.deepEqual((await choices(inUsd)).billed?.map(({ number }) => number), ['US3']);
  assert.deepEqual((await choices(paying)).billed?.map(({ number }) => number), ['8', '9']);
  const clearing = randomUUID();
  await inTenant(`INSERT INTO accounts (tenant_id, id, code, name, type, role)
    VALUES ('${mine}', '${clearing}', 'CLEARING', 'x', 'asset', 'gateway_clearing')`);
  const supposed = (await choices(received)).billed![0]!;
  assert.deepEqual([supposed.account, supposed.usedBefore], ['CLEARING', undefined]);
  const [other, taken] = [randomUUID(), randomUUID()];
  await inTenant(`INSERT INTO accounts (tenant_id, id, code, name, type, role)
    VALUES ('${mine}', '${other}', 'CLEARING2', 'x', 'asset', 'gateway_clearing')`);
  assert.equal((await choices(received)).billed?.[0].account, undefined);
  await inTenant(`WITH posted AS (
      INSERT INTO postings (tenant_id, id, kind, external_id, posting_date)
      VALUES ('${mine}', '${taken}', 'payment', 'acc:payment/test/1', '2025-04-02') RETURNING tenant_id, id)
    INSERT INTO posting_lines (tenant_id, posting_id, position, account_id, side, amount, currency)
    SELECT tenant_id, id, 1, '${other}', 'debit', 4600, 'NZD' FROM posted`);
  await inTenant(`INSERT INTO invoice_payments (tenant_id, gateway, payment_id, document_id, posting_id, paid_on, amount)
    VALUES ('${mine}', 'g', 'p1', '${sent}', '${taken}', '2025-04-02', 4500)`);
  const earlier = randomUUID();
  await inTenant(`WITH posted AS (
      INSERT INTO postings (tenant_id, id, kind, external_id, posting_date)
      VALUES ('${mine}', '${earlier}', 'payment', 'acc:payment/test/0', '2025-04-01') RETURNING tenant_id, id)
    INSERT INTO posting_lines (tenant_id, posting_id, position, account_id, side, amount, currency)
    SELECT tenant_id, id, 1, '${clearing}', 'debit', 100, 'NZD' FROM posted`);
  await inTenant(`INSERT INTO invoice_payments (tenant_id, gateway, payment_id, document_id, posting_id, paid_on, amount)
    VALUES ('${mine}', 'g', 'p0', '${sent}', '${earlier}', '2025-04-01', 100)`);
  assert.equal((await choices(received)).billed?.[0].account, 'CLEARING2');
  const refused = randomUUID();
  await inTenant(`WITH posted AS (
      INSERT INTO postings (tenant_id, id, kind, external_id, posting_date)
      VALUES ('${mine}', '${refused}', 'payment', 'acc:payment/test/2', '2025-04-03') RETURNING tenant_id, id)
    INSERT INTO posting_lines (tenant_id, posting_id, position, account_id, side, amount, currency)
    SELECT tenant_id, id, 1, '${clearing}', 'debit', 100, 'NZD' FROM posted`);
  await inTenant(`INSERT INTO invoice_payments (tenant_id, gateway, payment_id, document_id, posting_id, paid_on, amount)
    VALUES ('${mine}', 'g', 'p2', '${sent}', '${refused}', '2025-04-03', 100)`);
  await settle(refused, 'refused');
  const known = (await choices(received)).billed![0]!;
  assert.deepEqual([known.account, known.usedBefore], ['CLEARING2', true]);
  assert.equal((await choices(paying)).billed?.find(({ number }) => number === '8')?.account, 'CLEARING2');
  const [posting, note] = [randomUUID(), randomUUID()];
  await inTenant(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date)
    VALUES ('${mine}', '${posting}', 'credit', 'acc:credit/test/1', '2025-04-02')`);
  await inTenant(`INSERT INTO credit_notes (tenant_id, id, document_id, posting_id, number, credit_date, reason)
    VALUES ('${mine}', '${note}', '${invoice}', '${posting}', 'CN-7', '2025-04-02', 'x')`);
  await inTenant(`INSERT INTO credit_lines (tenant_id, credit_id, document_id, position, net, tax, gross)
    VALUES ('${mine}', '${note}', '${invoice}', 1, 600, 0, 600)`);
  assert.deepEqual((await choices(received)).documents[0].outstanding, { amount: '4000', currency: 'NZD' });
  assert.deepEqual(
    incoming.taxCodes.find(({ code }) => code === 'zero_sale')?.reasons[0],
    { code: 'exported_goods', label: 'Exported goods' },
  );
  assert.deepEqual(
    incoming.taxCodes.filter(({ supplyInfo }) => supplyInfo).map(({ code }) => code),
    ['standard_purchase', 'import_tax'],
  );
  await inTenant(`UPDATE documents SET removed_at = now() WHERE id = '${invoice}'`);
  await moneyOut(before, -4600, '2024-03-01');
  const unregistered = await choices(before);
  assert.deepEqual([unregistered.registered, unregistered.taxCodes], [false, []]);
  const pay = () => saveCoding(server, mine, paying, [{ document, amount: '-46.00' }], who);
  const paid = async () => (await listItems(server, mine)).find(({ id }) => id === document)?.paid;
  const fallen = () =>
    inTenant(`SELECT sum(d.tax)::int AS tax, count(*)::int AS count FROM tax_dues d
      JOIN tax_rows t ON t.tenant_id = d.tenant_id AND t.id = d.tax_row_id WHERE t.document_id = '${document}'`);

  const first = await pay();
  assert.ok('id' in first, JSON.stringify(first));
  assert.equal(await paid(), '4600');
  assert.equal((await documentDetail(server, mine, 'bill', document, () => true))!.paid.amount, '4600');
  assert.deepEqual((await choices()).documents.map(({ outstanding }) => outstanding.amount), ['6900']);
  const removal = await removeItem(server, mine, document, { by: { operator: 'tester' }, now: new Date() });
  assert.equal(removal && 'refused' in removal && removal.refused[0]!.code, 'item_paid');
  const listed = await openList(server, mine);
  assert.ok(!('refused' in listed));
  assert.equal(listed.items.find(({ id }) => id === document)!.kept, 'paid');
  await assert.rejects(inTenant(`UPDATE documents SET removed_at = now() WHERE id = '${document}'`), /paid document/);
  assert.deepEqual(await fallen(), [{ tax: 600, count: 1 }]);
  const pending = await taxReturnPreview(server, mine, { periodEnd: '2025-09-30' }, who.now);
  assert.ok('boxes' in pending, JSON.stringify(pending));
  assert.deepEqual(pending.unclaimed, []);
  await settle(first.id, 'booked');
  const unclaimed = await taxReturnPreview(server, mine, { periodEnd: '2025-09-30' }, who.now);
  assert.ok('boxes' in unclaimed, JSON.stringify(unclaimed));
  assert.deepEqual(
    unclaimed.unclaimed.map(({ tax, date, document }) => [tax.amount, date, document?.number]),
    [['600', '2025-05-02', '1']],
  );
  assert.equal(unclaimed.lines.filter((each) => each.document).length, 0);
  const rest = randomUUID();
  await moneyOut(rest, -6900);
  const second = await saveCoding(server, mine, rest, [{ document: document.toUpperCase(), amount: '-69.00' }], who);
  assert.ok('id' in second, JSON.stringify(second));
  assert.deepEqual([await paid(), await fallen()], ['11500', [{ tax: 1500, count: 2 }]]);
  assert.deepEqual((await choices()).documents, []);
  await settle(second.id, 'refused');
  assert.equal(await paid(), '4600');
  const unpaid = (await documentDetail(server, mine, 'bill', document, () => true))!;
  assert.deepEqual([unpaid.paid.amount, unpaid.payments.length], ['4600', 1]);
  const moneyIn = ({ history }: typeof unpaid) => history.filter(({ amount }) => amount).map(({ what, amount, by }) => `${what} ${amount!.amount} ${by}`);
  assert.deepEqual(moneyIn(unpaid), ['paid 4600 tester']);
  const again = await saveCoding(server, mine, rest, [{ document, amount: '-69.00' }], who);
  assert.ok('id' in again, JSON.stringify(again));
  assert.deepEqual(await fallen(), [{ tax: 2400, count: 3 }]);
  const owing = async (date: string) =>
    server.withTenant(mine, async (client) => (await client.query(openOn, [mine, date])).rows.find(({ id }) => id === document));
  const paidBy = async (date: string) => (await owing(date))?.paid;
  assert.equal(await owing('2025-05-02'), undefined);
  await settle(again.id, 'refused');
  assert.equal((await owing('2025-05-02'))?.notBooked, '0');
  const clashed = randomUUID();
  await inTenant(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
    VALUES ('${mine}', '${clashed}', 'bill', '9', 'Clashed', '2025-04-01', 'NZD')`);
  await inTenant(`INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross)
    SELECT tenant_id, '${clashed}', 1, id, 6000, 900, 6900 FROM accounts WHERE code = '400'`);
  await inTenant(`INSERT INTO tax_rows (tenant_id, id, document_id, registration_id, position, direction, code,
      supply_info, currency, net, tax, gross, home_net, home_tax, home_gross)
    SELECT tenant_id, gen_random_uuid(), '${clashed}', id, 1, 'purchase', 'standard_purchase', 'unknown', 'NZD',
      6000, 900, 6900, 6000, 900, 6900 FROM tax_registrations`);
  const clashing = await saveCoding(server, mine, rest, [{ document: clashed, amount: '-69.00' }], who);
  assert.ok('id' in clashing, JSON.stringify(clashing));
  await postingStore(server, mine).settle(clashing.id, { state: 'conflicted', entryId: 'held' });
  const clash = await server.withTenant(mine, async (client) =>
    (await client.query(openOn, [mine, '2025-05-02'])).rows.find(({ id }) => id === clashed));
  assert.deepEqual([clash?.paid, clash?.notBooked], ['0', '6900']);
  assert.deepEqual([await paidBy('2025-05-01'), await paidBy('2025-05-02')], ['0', '4600']);
  const foreign = await server.withTenant(theirs, async (client) => (await client.query(openOn, [mine, '2025-05-02'])).rows);
  assert.deepEqual(foreign, []);
  const said: string[] = [];
  const output = { say: (text: string) => said.push(text), warn: (text: string) => said.push(text) };
  const unused = () => Promise.reject(new Error('not used'));
  const host: Host = {
    open: async () => ({ database: new Database(new pg.Pool(at('accounting_server'))) }),
    input: unused,
    serve: unused,
    listen: unused,
    stopSignal: () => AbortSignal.abort(),
  };
  assert.equal(await run(['reverse', '--tenant', mine, '--posting', first.key], {}, output, host), exit.refusedInput);
  assert.match(said.join(), /bank undo/);
  const voiding = await voidDocument(server, null, mine, { kind: 'bill', id: document, reason: 'wrong' }, { by: { operator: 'Olive' }, now: new Date() });
  assert.equal('refused' in voiding && voiding.refused[0]!.code, 'bill_paid');
  const original = await planReversal(server, mine, first.key);
  assert.ok(!('refused' in original));
  const reversal = (await saveReversal(server, mine, original)) as string;
  await settle(reversal, 'booked');
  const unapproved = await voidDocument(server, null, mine, { kind: 'bill', id: document, reason: 'wrong' }, { by: { operator: 'Olive' }, now: new Date() });
  assert.equal('refused' in unapproved && unapproved.refused[0]!.code, 'open_item');
  await inTenant(`UPDATE accounts SET ledger_account_id = 'bank-ledger' WHERE code = '100' AND ledger_account_id IS NULL`);
  const books = asTheLedger({
    getBalance: async () => ({ totals: [], final: true, locked_through: '' }),
    listAccountLines: async () => ({
      lines: [first.id, reversal, 'elsewhere'].map((entry_id) => ({ entry_id, currency: 'NZD', amount: '4600' })),
    }),
  }) as unknown as Reads;
  const another = randomUUID();
  await inTenant(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
    VALUES ('${mine}', '${another}', 'bill', '2', 'Another', '2025-03-01', 'NZD')`);
  await inTenant(`INSERT INTO allocations (tenant_id, match_id, position, document_id, amount)
    SELECT tenant_id, id, 2, '${another}', 1 FROM bank_matches WHERE posting_id = '${first.id}'`);
  await inTenant(`INSERT INTO bill_drafts (tenant_id, id, lines, created_at, approved_at)
    VALUES ('${mine}', '${another}', '[]', now(), now())`);
  const view = await accountLines(server, books, mine, { code: '100', from: '2025-05-01', to: '2025-05-31' });
  assert.ok('lines' in view);
  const billed = { id: document, kind: 'bill', number: '1', party: 'Someone' };
  const paidFor = [billed, { id: another, kind: 'bill', number: '2', party: 'Another' }];
  assert.deepEqual(
    view.lines.map(({ description, bankLineId, documents }) => [description, bankLineId, documents]),
    [['y', paying, paidFor], ['y', paying, paidFor], [null, null, []]],
  );
  assert.equal(await paid(), '0');
  const [reversed] = await inTenant(`SELECT posting_date::text AS date FROM postings WHERE reverses_posting_id = '${first.id}'`);
  assert.equal(await paidBy(reversed!.date), '0');
  const bill = (await documentDetail(server, mine, 'bill', document, () => true))!;
  assert.ok(bill.payments.some(({ from, booked }) => from === 'bank' && booked === 'reversed'));
  assert.deepEqual([bill.paid.amount, bill.sent], ['0', false]);
  assert.deepEqual(bill.history.filter(({ what }) => what === 'paid' || what === 'payment_undone').map(({ what, amount }) => `${what} ${amount!.amount}`), ['paid 4600', 'payment_undone 4600']);
  const undone = (await documentDetail(server, mine, 'bill', another, () => true))!;
  assert.ok(undone.payments.length > 0 && undone.actions.includes('void'));
  assert.deepEqual(bill.booking, { state: 'none', refusal: null });
  const from = bill.payments.find(({ bankLine }) => bankLine?.id === paying)!.bankLine!;
  const [version] = await inTenant(`SELECT bank_account_id AS account, line_date::text AS date FROM bank_line_versions
    WHERE line_id = '${paying}' ORDER BY number DESC LIMIT 1`);
  assert.deepEqual(from, { id: paying, account: version!.account, date: version!.date });
  assert.deepEqual(bill.lines.map(({ account, gross }) => [account.code, gross.amount]), [['400', '11500']]);
  assert.equal(await documentDetail(server, theirs, 'bill', document, () => true), undefined);
  const firstPage = await documentList(server, mine, 'bill', {}, 1);
  const secondPage = await documentList(server, mine, 'bill', { before: firstPage.next! }, 1);
  assert.equal(secondPage.documents.length, 1);
  assert.notEqual(secondPage.documents[0].id, firstPage.documents[0].id);
  assert.deepEqual(await documentList(server, theirs, 'bill'), { documents: [], next: null });
  assert.deepEqual(await fallen(), [{ tax: 1800, count: 4 }]);
  assert.ok(!('refused' in (await removeItem(server, mine, document, { by: { operator: 'tester' }, now: new Date() }))));
  assert.equal(await paidBy('2025-05-01'), undefined);
  const gone = await saveCoding(server, mine, paying, [{ document, amount: '-46.00' }], who);
  assert.equal('refused' in gone && gone.refused[0].code, 'unknown_document');
  await inTenant(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
    SELECT '${mine}', gen_random_uuid(), 'bill', 'M' || n, 'Many', '2025-04-02', 'NZD' FROM generate_series(1, 201) n`);
  await inTenant(`INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross)
    SELECT d.tenant_id, d.id, 1, a.id, 100, 0, 100 FROM documents d, accounts a WHERE d.party = 'Many' AND a.code = '400'`);
  assert.equal((await choices(before)).documents.length, 200);
  const many = await documentList(server, mine, 'bill');
  assert.equal(many.documents.length, 100);
  await inTenant(`UPDATE documents SET removed_at = now() WHERE id = '${many.documents.at(-1)!.id}'`);
  const following = await documentList(server, mine, 'bill', { before: many.next! });
  assert.equal(following.documents.length, 100);
  assert.ok(following.documents.every(({ id }) => !many.documents.some((seen) => seen.id === id)));
  const reported = await server.withTenant(mine, async (client) => (await client.query(openOn, [mine, '9999-12-31'])).rows);
  const walked: string[] = [];
  let next: string | undefined;
  do {
    const page = await documentList(server, mine, 'bill', { before: next }, 100, 7);
    walked.push(...page.documents.map(({ id }) => id));
    next = page.next ?? undefined;
  } while (next);
  assert.deepEqual(walked.sort(), reported.filter(({ kind }) => kind === 'bill').map(({ id }) => id).sort());
  await inTenant(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
    VALUES ('${mine}', gen_random_uuid(), 'bill', 'Q  7%', 'Zed  Supplies', '2025-04-02', 'NZD')`);
  await inTenant(`INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross)
    SELECT d.tenant_id, d.id, n, a.id, x, 0, x FROM documents d, accounts a, (VALUES (1, 100), (2, -100)) v(n, x)
    WHERE d.number = 'Q  7%' AND a.code = '400'`);
  const numbers = async (wanted: Parameters<typeof documentList>[3]) =>
    (await documentList(server, mine, 'bill', wanted)).documents.map(({ number }) => number);
  assert.deepEqual(await numbers({ search: 'q 7' }), []);
  assert.deepEqual(await numbers({ search: 'q 7', show: 'paid' }), ['Q  7%']);
  assert.deepEqual(await numbers({ search: 'zED sup', show: 'all' }), ['Q  7%']);
  assert.deepEqual(await numbers({ search: '%', show: 'all' }), ['Q  7%']);
  assert.deepEqual(await numbers({ search: ' zed   sup ', show: 'all' }), ['Q  7%']);
  assert.deepEqual(await numbers({ search: 'many', show: 'paid' }), []);
  const settled: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await documentList(server, mine, 'bill', { show: 'paid', before: cursor }, 100, 7);
    settled.push(...page.documents.map(({ number }) => number));
    cursor = page.next ?? undefined;
  } while (cursor);
  assert.ok(settled.includes('Q  7%') && !settled.some((number) => number.startsWith('M')));
});

test('a coding is saved only as the person was shown it, once, and in their name', async () => {
  const [shown, user] = [randomUUID(), randomUUID()];
  await inTenant(`INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id)
    SELECT tenant_id, '${shown}', bank_account_id, upload_id FROM bank_lines WHERE id = '${line}'`);
  await inTenant(`INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency,
      description) SELECT tenant_id, '${shown}', bank_account_id, 1, line_date, amount, currency, description
      FROM bank_line_versions WHERE line_id = '${line}'`);
  await inTenant(`INSERT INTO users (tenant_id, id, name) VALUES ('${mine}', '${user}', 'Sam')`);
  const plan = await shownPlan(server, { tenant: mine, line: shown, parts, maxAgeDays: 4 });
  assert.ok('plan' in plan, JSON.stringify(plan));
  assert.equal(plan.rate, null);
  assert.deepEqual(plan.entry.map(({ code, side, amount }) => `${code} ${side} ${amount.amount}`), [
    '100 credit 11500',
    '400 debit 10000',
    '820 debit 1500',
  ]);
  assert.deepEqual(await lineCoding(server, mine, shown), { coding: null });
  const [{ account }] = await inTenant(`SELECT bank_account_id AS account FROM bank_lines WHERE id = '${shown}'`);
  const listed = async (openOnly: boolean) => {
    const page = (await linePage(server, mine, account, undefined, openOnly))!;
    return { found: page.lines.find(({ id }) => id === shown)?.coding, open: page.open };
  };
  const before = await listed(true);
  assert.equal(before.found, null);
  assert.equal(await lineCoding(server, theirs, shown), undefined);
  const foreign = await submitCoding(server, { tenant: theirs, user, line: shown, parts, seen: plan.plan, maxAgeDays: 4 });
  assert.equal('refused' in foreign && foreign.refused[0].code, 'no_line');
  const submit = (seen: string, given = parts) =>
    submitCoding(server, { tenant: mine, user, line: shown, parts: given, seen, maxAgeDays: 4 });
  const refusal = async (result: ReturnType<typeof submit>) => {
    const done = await result;
    assert.ok('refused' in done);
    assert.equal(rejected(done).code, 'conflict');
    return done.refused[0].code;
  };
  assert.equal(await refusal(submit(plan.plan, [{ ...parts[0], supplyInfo: 'not_held' }])), 'plan_changed');
  assert.deepEqual(await submit(plan.plan), { coding: { key: `acc:bank/${shown}/1`, state: 'pending' } });
  assert.equal(await refusal(submit(plan.plan)), 'coded');
  const events = await inTenant(`SELECT user_id FROM events WHERE action = 'coded' AND subject = '${shown}'`);
  assert.deepEqual(events, [{ user_id: user }]);
  assert.deepEqual(await listed(false), { found: 'pending', open: null });
  assert.deepEqual(await listed(true), { found: undefined, open: before.open! - 1 });
  const read = await lineCoding(server, mine, shown);
  assert.deepEqual([read?.coding?.state, read?.coding?.entry], ['pending', plan.entry]);
  const [{ id }] = await inTenant(`SELECT id FROM postings WHERE external_id = 'acc:bank/${shown}/1'`);
  await settle(id, 'refused');
  const refused = await lineCoding(server, mine, shown);
  assert.deepEqual([refused?.coding?.state, refused?.coding?.refusal], ['refused', 'PERIOD_LOCKED']);
  const chosenBefore = async () => {
    const found = await codingChoices(server, mine, shown);
    assert.ok(found && !('refused' in found));
    return found.earlier;
  };
  const wasTried = await chosenBefore();
  assert.equal(wasTried?.refused?.refusal, 'PERIOD_LOCKED');
  assert.deepEqual(wasTried?.parts, [{ account: '400', name: 'x', amount: '-11500', tax: 'standard_purchase', supplyInfo: 'held' }]);
  assert.deepEqual(await listed(true), before);

  const again = await shownPlan(server, { tenant: mine, line: shown, parts, maxAgeDays: 4 });
  assert.ok('plan' in again);
  await submit(again.plan);
  const key = `acc:bank/${shown}/2`;
  const undo = (tenant = mine, given = key) => submitUndo(server, { tenant, user, line: shown, key: given });
  const kept = async (given = key, code = 'conflict') => {
    const result = await undo(mine, given);
    assert.ok(result && 'refused' in result);
    assert.equal(rejected(result).code, code);
    return result.refused[0].code;
  };
  assert.equal(await kept(), 'coding_pending');
  assert.equal(await kept(`acc:bank/${shown}/1`), 'not_coded');
  assert.equal(await kept(`acc:bank/${line}/1`), 'not_coded');
  const [{ id: second }] = await inTenant(`SELECT id FROM postings WHERE external_id = '${key}'`);
  await settle(second, 'booked');
  assert.equal(await undo(theirs), undefined);
  assert.deepEqual(await Promise.all([undo(), undo()]), [{ undo: { state: 'pending' } }, { undo: { state: 'pending' } }]);
  const undoing = await lineCoding(server, mine, shown);
  assert.deepEqual(undoing?.coding?.undo, { state: 'pending', refusal: null });
  const undone = await inTenant(`SELECT user_id FROM events WHERE action = 'undone' AND subject = '${shown}'`);
  assert.deepEqual(undone, [{ user_id: user }]);
  const [{ id: reversal }] = await inTenant(`SELECT id FROM postings WHERE external_id = '${key}/void'`);
  await settle(reversal, 'booked');
  assert.deepEqual(await lineCoding(server, mine, shown), { coding: null });
  assert.deepEqual(await chosenBefore(), { parts: wasTried?.parts, payee: null, note: null });
  assert.deepEqual(await undo(), { undo: { state: 'booked' } });
  assert.deepEqual(await submit(again.plan), { coding: { key: `acc:bank/${shown}/3`, state: 'pending' } });
  assert.deepEqual(await undo(), { undo: { state: 'booked' } });
  assert.equal((await lineCoding(server, mine, shown))?.coding?.undo, null);
  const newest = `acc:bank/${shown}/3`;
  const [{ id: third }] = await inTenant(`SELECT id FROM postings WHERE external_id = '${newest}'`);
  await settle(third, 'booked');
  assert.deepEqual(await undo(mine, newest), { undo: { state: 'pending' } });
  const voids = () => inTenant(`SELECT id FROM postings WHERE external_id = '${newest}/void' AND state <> 'refused'`);
  const [{ id: tried }] = await voids();
  await settle(tried, 'refused');
  assert.deepEqual(await undo(mine, newest), { undo: { state: 'pending' } });
  const [{ id: retried }] = await voids();
  assert.notEqual(retried, tried);
  await inTenant(`UPDATE postings SET state = 'conflicted' WHERE id = '${retried}'`);
  assert.equal(await kept(newest, 'refused'), 'conflicted');
  assert.equal((await voids()).length, 1);
});

test('a journal is booked once under its id, described in reports and reversed, for its tenant only', async () => {
  const user = randomUUID();
  await inTenant(`INSERT INTO users (tenant_id, id, name, role) VALUES ('${mine}', '${user}', 'Sam', 'owner')`);
  const journal = {
    id: randomUUID(),
    date: '2024-05-31',
    reason: 'Year end accrual',
    lines: [
      { account: '400', side: 'debit' as const, amount: '12.50' },
      { account: '820', side: 'credit' as const, amount: '12.50' },
    ],
  };
  const codeOf = (result: object) => ('refused' in result ? (result.refused as { code: string }[])[0].code : undefined);
  const book = (change = {}, save = true) =>
    bookJournal(server, { tenant: mine, by: { user }, journal: { ...journal, ...change }, now: new Date(), save });
  assert.deepEqual(await book({}, false), { rows: [], currency: 'NZD' });
  assert.deepEqual(await readJournals(server, mine), []);
  const first = await book();
  assert.ok('posting' in first, JSON.stringify(first));
  assert.deepEqual(await book(), first);
  assert.equal(codeOf(await book({ reason: 'Another' })), 'journal_exists');
  const spare = { id: randomUUID() };
  assert.ok('posting' in (await book(spare)));
  await inTenant(`UPDATE postings SET state = 'refused', refusal = 'PERIOD_LOCKED' WHERE external_id = '${journalKey(spare.id)}'`);
  const [refused] = await inTenant(`SELECT id FROM postings WHERE external_id = '${journalKey(spare.id)}'`);
  assert.deepEqual(await book(spare), { posting: refused.id, rows: [], currency: 'NZD' });
  const posting = `external_id = '${journalKey(journal.id)}'`;
  await inTenant(`UPDATE postings SET state = 'booked', entry_id = 'journal-entry' WHERE ${posting}`);
  const posted = await postedByEntry(server, mine, [{ entry_id: 'journal-entry' }]);
  assert.equal(posted.get('journal-entry')!.description, 'Year end accrual');
  const original = await planReversal(server, mine, journalKey(journal.id));
  assert.ok(!('refused' in original));
  await saveReversal(server, mine, original);
  const listed = await readJournals(server, mine);
  assert.deepEqual(
    listed.map(({ id, writtenBy, state, undo }) => [id, writtenBy, state, undo]),
    [[spare.id, 'Sam', 'refused', null], [journal.id, 'Sam', 'booked', 'pending']],
  );
  assert.deepEqual((await readJournals(server, mine, { before: spare.id.toUpperCase() })).map(({ id }) => id), [journal.id]);
  const both = await inTenant(`SELECT id FROM postings WHERE ${posting} OR reverses_posting_id IN (SELECT id FROM postings WHERE ${posting})`);
  const undoable = [{ what: 'later' as const, found: both.map(({ id }) => ({ key: id as string, of: '' })), parts: [] }];
  const linked = await server.withTenant(mine, (client) => causeLinks(client, mine, undoable));
  assert.deepEqual([...linked.values()], [{ to: 'journal', id: journal.id }, { to: 'journal', id: journal.id }]);
  assert.deepEqual(await readJournals(server, theirs), []);
  const one = await journalDetail(server, mine, journal.id);
  assert.deepEqual(one!.written, journal.lines.map((line) => ({ ...line, amount: { amount: '1250', currency: 'NZD' } })));
  assert.equal(await journalDetail(server, theirs, journal.id), undefined);
  const choices = await journalChoices(server, mine, undefined, new Date());
  assert.ok(!('refused' in choices));
  const offered = choices.accounts.map(({ code }) => code);
  assert.deepEqual(['400', '820', '100'].map((code) => offered.includes(code)), [true, true, false]);
  const offeredOn = async (date: string) => {
    const found = await journalChoices(server, mine, date, new Date());
    assert.ok(!('refused' in found), JSON.stringify(found));
    return [found.registered, found.taxCodes.some(({ code }) => code === 'outside')];
  };
  assert.deepEqual(await offeredOn('2024-05-31'), [true, true]);
  assert.deepEqual(await offeredOn('2000-01-01'), [false, false]);
  assert.equal(codeOf(await journalChoices(server, randomUUID(), undefined, new Date())), 'no_books');
  const banked = { id: randomUUID(), lines: [{ ...journal.lines[0], account: '100' }, journal.lines[1]] };
  assert.equal(codeOf(await book(banked)), 'account');
  const earliest = { id: randomUUID(), date: '2024-03-31' };
  const said: string[] = [];
  const output = { say: (text: string) => said.push(text), warn: (text: string) => said.push(text) };
  const unused = () => Promise.reject(new Error('not used'));
  const host: Host = {
    open: async () => ({ database: new Database(new pg.Pool(at('accounting_server'))) }),
    input: async () => Buffer.from(JSON.stringify({ ...journal, ...earliest })),
    serve: unused,
    listen: unused,
    stopSignal: () => AbortSignal.abort(),
  };
  assert.equal(await run(['journal', 'book', '--tenant', mine], {}, output, host), exit.done, said.join());
  assert.match(said.join('\n'), /debit 400 12\.50\n.*\nnothing is written/);
  const denied = () => Promise.reject(Object.assign(new Error('denied'), { code: grpc.PERMISSION_DENIED }));
  const sending: Host = {
    ...host,
    open: async () => ({
      database: new Database(new pg.Pool(at('accounting_server'))),
      ledger: { appendEntry: denied, close: () => undefined } as unknown as Ledger,
    }),
    input: async () => Buffer.from(JSON.stringify({ ...journal, id: typed })),
  };
  const typed = randomUUID();
  const by = ['--tenant', mine, '--book', '--by', 'Alex'];
  await run(['journal', 'book', ...by], {}, output, sending);
  const [{ id: written }] = await inTenant(
    `UPDATE postings SET state = 'booked', entry_id = 'typed-entry' WHERE external_id = '${journalKey(typed)}' RETURNING id`,
  );
  await run(['reverse', ...by, '--posting', journalKey(typed)], {}, output, sending);
  assert.deepEqual(
    await inTenant(`SELECT action FROM events WHERE operator = 'Alex' AND subject = '${written}' ORDER BY seq`),
    [{ action: 'journal_booked' }, { action: 'undone' }],
  );
  assert.equal((await readJournals(server, mine)).find(({ id }) => id === typed)?.writtenBy, 'Alex');
  assert.ok('posting' in (await book(earliest)));
  const ids = await inTenant(`SELECT code, id FROM accounts WHERE code IN ('400', '820') ORDER BY code`);
  const opening = {
    date: '2024-03-31',
    currency: 'NZD',
    timeZone: 'Pacific/Auckland',
    lines: [
      { account: ids[0].id, side: 'debit' as const, amount: 100n },
      { account: ids[1].id, side: 'credit' as const, amount: 100n },
    ],
  };
  const open = () => saveOpening(server, mine, opening as Parameters<typeof saveOpening>[2], { user });
  const late = await open();
  assert.equal(typeof late === 'string' ? late : codeOf(late), 'journal_before_opening');
  await inTenant(`UPDATE postings SET state = 'refused', refusal = 'PERIOD_LOCKED' WHERE external_id = '${journalKey(earliest.id)}'`);
  const openings = async () => (await refusedList()).filter(({ what }) => what === 'Opening balances').map(({ key }) => key);
  const entered = await open();
  assert.ok(typeof entered === 'string');
  await settle(entered, 'refused');
  const stopped = await openings();
  assert.equal(stopped.length, 1);
  assert.equal(typeof (await open()), 'string');
  assert.deepEqual(await openings(), []);
  assert.deepEqual(await inTenant(`SELECT count(*)::int AS count FROM postings WHERE external_id = '${stopped[0]}'`), [{ count: 2 }]);
  assert.equal(codeOf(await book({ id: randomUUID(), date: '2024-03-31' })), 'before_opening');
  const events = await inTenant(`SELECT action FROM events WHERE user_id = '${user}' ORDER BY action`);
  assert.deepEqual([...new Set(events.map(({ action }) => action))], ['journal_booked', 'opening_submitted']);

  const caller = { tenant: mine, user, now: new Date() };
  const sent: string[] = [];
  const send = async (tenant: string) => void sent.push(tenant);
  const given = { ...journal, id: randomUUID() };
  const taxed = { ...given.lines[0], tax: 'standard_purchase', supplyInfo: 'held' };
  for (const [side, other, amount] of [['debit', 'credit', '163'], ['credit', 'debit', '-163']] as const) {
    const lines = [{ ...taxed, side }, { ...given.lines[1], side: other }];
    assert.deepEqual(await planJournal(server, caller, { ...given, lines }), {
      date: given.date,
      tax: [{ row: 1, code: 'standard_purchase', tax: { amount, currency: 'NZD' } }],
    });
  }
  const locked = await planJournal(server, caller, { ...given, lines: [taxed, given.lines[1]] }, { lockedThrough: given.date });
  assert.deepEqual('moved' in locked && locked.moved, { bookedOn: '2024-06-01', gst: { periodEnd: '2024-09-30', filed: false } });
  const exempt = { ...given, lines: [{ ...given.lines[0], tax: 'exempt' }, given.lines[1]] };
  const untaxed = await planJournal(server, caller, exempt, { lockedThrough: given.date });
  assert.deepEqual('moved' in untaxed ? untaxed.moved : untaxed, { bookedOn: '2024-06-01' });
  assert.equal((await readJournals(server, mine, { id: given.id })).length, 0);
  const saved = await submitJournal(server, send, caller, given);
  assert.ok('journal' in saved);
  assert.deepEqual([saved.journal.id, saved.journal.state], [given.id, 'pending']);
  const undo = (tenant = mine) => undoJournal(server, send, { ...caller, tenant }, given.id.toUpperCase());
  assert.equal(codeOf((await undo())!), 'not_booked');
  assert.equal(await undo(theirs), undefined);
  await inTenant(`UPDATE postings SET state = 'booked', entry_id = 'sent-entry' WHERE external_id = '${journalKey(given.id)}'`);
  for (const again of [await undo(), await undo()]) assert.equal(again && 'journal' in again && again.journal.undo, 'pending');
  assert.deepEqual(sent, [mine, mine, mine]);
  const undone = await inTenant(`SELECT count(*)::int AS count FROM events WHERE user_id = '${user}' AND action = 'undone'`);
  assert.deepEqual(undone, [{ count: 1 }]);
  await inTenant(`UPDATE postings SET state = 'refused', refusal = 'PERIOD_LOCKED through 2026-06-30'
    WHERE external_id = '${journalKey(given.id)}/void'`);
  const [kept] = await readJournals(server, mine, { id: given.id });
  assert.deepEqual([kept!.undo, kept!.undoRefusal], [null, 'PERIOD_LOCKED through 2026-06-30']);
  const retried = await undo();
  assert.ok(retried && 'journal' in retried);
  assert.deepEqual([retried.journal.undo, retried.journal.undoRefusal], ['pending', null]);
  await inTenant(`UPDATE postings SET state = 'refused', refusal = 'PERIOD_LOCKED through 2026-07-31'
    WHERE external_id = '${journalKey(given.id)}/void' AND state = 'pending'`);
  const [latest] = await readJournals(server, mine, { id: given.id });
  assert.equal(latest!.undoRefusal, 'PERIOD_LOCKED through 2026-07-31');
  await undo();
  const tried = () => inTenant(`SELECT state FROM postings WHERE external_id = '${journalKey(given.id)}/void' ORDER BY state`);
  await inTenant(`UPDATE postings SET state = 'conflicted' WHERE external_id = '${journalKey(given.id)}/void' AND state = 'pending'`);
  const made = await tried();
  assert.equal(made.filter(({ state }) => state === 'conflicted').length, 1);
  assert.equal(codeOf((await undo())!), 'conflicted');
  assert.deepEqual(await tried(), made);
});

test('every figure under the menu is what its own list holds', async () => {
  const figures = await menuFigures(server, mine, () => true, new Date('2026-06-30T13:00:00Z'));
  const returns = await taxReturns(server, mine);
  assert.ok('next' in returns && returns.next);
  assert.deepEqual(figures.gstReturn, dated(returns.next, '2026-07-01'));
  const accounts = await bankAccounts(server, mine);
  const listed = await Promise.all(accounts.map(async ({ id, label }) => {
    const page = (await linePage(server, mine, id, undefined, true))!;
    assert.equal(page.lines.length, page.open! + page.held!);
    const held = page.lines.find((each) => each.held);
    return { id, label, toCode: page.open, held: page.held, ...(held && { heldLine: held.id }) };
  }));
  assert.deepEqual(figures.bankAccounts, listed);
  assert.ok(listed.some(({ held }) => held));
  assert.equal(figures.refusedBookings, (await refusedList()).length);
  const disputed = (await refusedList()).filter(({ state }) => state === 'conflicted').length;
  const [{ id }] = await inTenant(`SELECT id FROM postings WHERE external_id = 'acc:bank/${line}/3'`);
  await postingStore(server, mine).settle(id, { state: 'conflicted' });
  await inTenant(`UPDATE bank_lines SET gone_at = now() WHERE id = '${line}'`);
  assert.equal((await refusedList()).filter(({ state }) => state === 'conflicted').length, disputed);
  assert.ok(disputed > 0);
});

test('a coding keeps who was paid and what for, through undo, and proposes them next time', async () => {
  const [first, next] = [randomUUID(), randomUUID()];
  for (const id of [first, next]) {
    await inTenant(`INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id)
      SELECT tenant_id, '${id}', bank_account_id, upload_id FROM bank_lines WHERE id = '${line}'`);
    await inTenant(`INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency,
        description) SELECT tenant_id, '${id}', bank_account_id, 1, line_date, amount, currency, 'EXAMPLE SUPPLIES'
        FROM bank_line_versions WHERE line_id = '${line}'`);
  }
  const about = { contact: { name: 'Example Supplies' }, note: 'paper' };
  const plan = await shownPlan(server, { tenant: mine, line: first, parts, maxAgeDays: 4, about: about });
  assert.ok('plan' in plan);
  assert.deepEqual([plan.contact, plan.note], [{ id: null, name: 'Example Supplies' }, 'paper']);
  assert.deepEqual(await inTenant('SELECT FROM contacts'), []);
  const changed = await saveCoding(server, mine, first, parts, { ...who, seen: plan.plan }, { ...about, note: 'ink' });
  assert.equal('refused' in changed && changed.refused[0].code, 'plan_changed');
  const swapped = await saveCoding(server, mine, first, parts, { ...who, seen: plan.plan }, { ...about, contact: { name: 'Other' } });
  assert.equal('refused' in swapped && swapped.refused[0].code, 'plan_changed');
  const coded = await saveCoding(server, mine, first, parts, { ...who, seen: plan.plan }, about);
  assert.ok('id' in coded, JSON.stringify(coded));
  const [{ id }] = await inTenant('SELECT id FROM contacts WHERE source_id IS NULL');
  const contact = { id, name: 'Example Supplies' };
  const kept = (await lineCoding(server, mine, first))?.coding;
  assert.deepEqual([kept?.contact, kept?.note], [contact, 'paper']);
  const proposal = { account: '400', tax: 'standard_purchase', contact };
  const choices = async () => {
    const found = await codingChoices(server, mine, next);
    assert.ok(found && 'last' in found);
    return found.last;
  };
  assert.deepEqual(await choices(), proposal);
  const used = async () => {
    const offered = await codingChoices(server, mine, next);
    assert.ok(offered && 'accounts' in offered);
    return offered.accounts.find(({ code }) => code === '400')?.last;
  };
  const [{ date }] = await inTenant(`SELECT line_date::text AS date FROM bank_line_versions WHERE line_id = '${first}'`);
  assert.deepEqual(await used(), { tax: 'standard_purchase', date, text: 'EXAMPLE SUPPLIES' });

  await settle(coded.id, 'booked');
  const posted = (await postedByEntry(server, mine, [{ entry_id: coded.id }])).get(coded.id);
  assert.deepEqual([posted?.contact, posted?.note], ['Example Supplies', 'paper']);
  const original = await planReversal(server, mine, coded.key);
  assert.ok('kind' in original);
  const reversal = (await saveReversal(server, mine, original)) as string;
  await settle(reversal, 'booked');
  const taken = (await postedByEntry(server, mine, [{ entry_id: reversal }])).get(reversal);
  assert.deepEqual([taken?.contact, taken?.note, taken?.bankLineId], ['Example Supplies', 'paper', first]);
  assert.deepEqual(await choices(), proposal);
  assert.notEqual((await used())?.text, 'EXAMPLE SUPPLIES');
  await inTenant(`UPDATE contacts SET name = 'Renamed Supplies' WHERE id = '${id}'`);
  const undone = (await postedByEntry(server, mine, [{ entry_id: coded.id }])).get(coded.id);
  assert.deepEqual([undone?.contact, undone?.note], ['Example Supplies', 'paper']);
  await inTenant(`UPDATE contacts SET name = 'Example Supplies' WHERE id = '${id}'`);

  const again = await saveCoding(server, mine, next, parts, who, { contact: { name: 'example  SUPPLIES' } });
  assert.ok('id' in again, JSON.stringify(again));
  assert.equal((await inTenant('SELECT FROM contacts')).length, 1);
  assert.deepEqual((await lineCoding(server, mine, next))?.coding?.contact, contact);
  const unknown = await shownPlan(server, { tenant: mine, line: first, parts, maxAgeDays: 4, about: { contact: { id: randomUUID() } } });
  assert.equal('refused' in unknown && unknown.refused[0].code, 'no_contact');
  const foreign = randomUUID();
  await inTenant(
    `INSERT INTO contacts (tenant_id, id, name, email, country, address_lines, tax_number, changed_at)
     VALUES ('${theirs}', '${foreign}', 'Elsewhere', '', '', '{}', '', 1)`,
    theirs,
  );
  const crossed = await shownPlan(server, { tenant: mine, line: first, parts, maxAgeDays: 4, about: { contact: { id: foreign } } });
  assert.equal('refused' in crossed && crossed.refused[0].code, 'no_contact');
  const later = await saveCoding(server, mine, first, parts, who, { contact: { name: 'Second Payee' } });
  assert.ok('id' in later, JSON.stringify(later));
  assert.equal((await choices())?.contact?.name, 'Second Payee');
  await settle(later.id, 'refused');
  assert.equal((await choices())?.contact?.name, 'Example Supplies');
  const third = randomUUID();
  await inTenant(`INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id)
    SELECT tenant_id, '${third}', bank_account_id, upload_id FROM bank_lines WHERE id = '${line}'`);
  await inTenant(`INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency,
      description) SELECT tenant_id, '${third}', bank_account_id, 1, line_date, amount, currency, 'Example Supplies 0231'
      FROM bank_line_versions WHERE line_id = '${first}'`);
  const alike = async () => {
    const found = await codingChoices(server, mine, third);
    assert.ok(found && 'accounts' in found);
    return found.again;
  };
  assert.equal(await alike(), undefined);
  const picked = await saveCoding(server, mine, first, parts, who, { contact: { id } });
  assert.ok('id' in picked, JSON.stringify(picked));
  assert.deepEqual((await lineCoding(server, mine, first))?.coding?.contact, contact);
  assert.deepEqual(await alike(), { account: '400', tax: 'standard_purchase', date, text: 'EXAMPLE SUPPLIES' });
  const reworded = randomUUID();
  await inTenant(`INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id)
    SELECT tenant_id, '${reworded}', bank_account_id, upload_id FROM bank_lines WHERE id = '${line}'`);
  await inTenant(`INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency,
      description) SELECT tenant_id, '${reworded}', bank_account_id, 1, line_date, amount, currency, 'Example Supplies OCT RF4K'
      FROM bank_line_versions WHERE line_id = '${first}'`);
  const near = await codingChoices(server, mine, reworded);
  assert.ok(near && 'accounts' in near);
  assert.deepEqual([near.again, near.alike], [undefined, { account: '400', tax: 'standard_purchase', date, text: 'EXAMPLE SUPPLIES' }]);
  const received = randomUUID();
  await inTenant(`INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id)
    SELECT tenant_id, '${received}', bank_account_id, upload_id FROM bank_lines WHERE id = '${line}'`);
  await inTenant(`INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency,
      description) SELECT tenant_id, '${received}', bank_account_id, 1, line_date, -amount, currency, 'EXAMPLE SUPPLIES'
      FROM bank_line_versions WHERE line_id = '${first}'`);
  const incoming = await codingChoices(server, mine, received);
  assert.equal(incoming && 'last' in incoming ? incoming.last : 'no answer', null);
  assert.ok(incoming && 'accounts' in incoming);
  assert.equal(incoming.again, undefined);
  const sold = await saveCoding(server, mine, received, [{ account: '400', amount: '115.00', tax: 'exempt' }], who);
  assert.ok('id' in sold, JSON.stringify(sold));
  assert.equal((await used())?.tax, 'standard_purchase');
  const spent = randomUUID();
  await inTenant(`INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id)
    SELECT tenant_id, '${spent}', bank_account_id, upload_id FROM bank_lines WHERE id = '${line}'`);
  await inTenant(`INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency,
      description) SELECT tenant_id, '${spent}', bank_account_id, 1, line_date, amount, currency, 'OTHER SUPPLIES'
      FROM bank_line_versions WHERE line_id = '${first}'`);
  const exempted = await saveCoding(server, mine, spent, [{ account: '400', amount: '-115.00', tax: 'exempt' }], who);
  assert.ok('id' in exempted, JSON.stringify(exempted));
  assert.equal((await used())?.tax, 'exempt');
  await settle(exempted.id, 'refused');
  assert.equal((await used())?.tax, 'standard_purchase');
});

test('a bill is likely coded already when parts of a line add up to it, and never by a sale', async () => {
  const lines = [[randomUUID(), -11500], [randomUUID(), 11500]] as const;
  for (const [id, amount] of lines) {
    await inTenant(`INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id)
      SELECT tenant_id, '${id}', bank_account_id, upload_id FROM bank_lines WHERE id = '${line}'`);
    await inTenant(`INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency,
        description) SELECT tenant_id, '${id}', bank_account_id, 1, '2026-08-01', ${amount}, currency, description
        FROM bank_line_versions WHERE line_id = '${line}'`);
  }
  const split = [{ ...parts[0]!, amount: '-100.00' }, { account: '400', amount: '-15.00', tax: 'zero_purchase' }];
  const sale = [{ account: '400', amount: '115.00', tax: 'standard_sale' }];
  for (const [index, coding] of [split, sale].entries()) {
    const result = await saveCoding(server, mine, lines[index]![0], coding, who);
    assert.ok('id' in result, JSON.stringify(result));
  }
  const bill = { party: 'x', date: '2026-08-01', currency: 'NZD', lines: [{ gross: 11500n }] };
  const found = await server.withTenant(mine, (client) => likelyTwice(client, mine, bill));
  assert.deepEqual(found.map(({ code, value }) => [code, value]), [['likely_coded', lines[0][0]]]);
  const draft = randomUUID();
  const typed = readFields({ supplier: 'New Supplier', number: 'P1', date: '2026-08-01', lines: [{ account: '400', amount: '11500', taxCode: 'standard_purchase' }] })!;
  await createDraft(server, mine, draft, typed, who);
  const planned = await planApproval(server, mine, { id: draft, revision: 1, supplyInfo: 'held' }, { maxAgeDays: 4 });
  assert.ok('entry' in planned, JSON.stringify(planned));
  assert.deepEqual(planned.contact, { id: null, name: 'New Supplier' });
  assert.deepEqual(planned.tax.map(({ row, net, tax }) => [row, net.amount, tax.amount]), [[1, '10000', '1500']]);
  assert.deepEqual(planned.warnings.map(({ code, value }) => [code, value]), [['likely_coded', lines[0][0]]]);
  const untold = await planApproval(server, mine, { id: draft, revision: 1 }, { maxAgeDays: 4 });
  assert.deepEqual('refused' in untold && untold.refused.map(({ code }) => code), ['supply_info']);
  assert.deepEqual(await inTenant(`SELECT id FROM documents WHERE id = '${draft}'`), []);
  assert.equal((await command(`bank undo --line ${lines[0][0]} --book --by someone`))[0], exit.done);
  assert.deepEqual(await server.withTenant(mine, (client) => likelyTwice(client, mine, bill)), []);
  const [before, next] = [randomUUID(), randomUUID()];
  for (const [id, month] of [[before, 'SEP'], [next, 'OCT']] as const) {
    await inTenant(`INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id)
      SELECT tenant_id, '${id}', bank_account_id, upload_id FROM bank_lines WHERE id = '${line}'`);
    await inTenant(`INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency,
        description) SELECT tenant_id, '${id}', bank_account_id, 1, '2026-09-01', -11500, currency, 'COAST POWER ${month}'
        FROM bank_line_versions WHERE line_id = '${line}' ORDER BY number DESC LIMIT 1`);
  }
  await inTenant(`INSERT INTO accounts (tenant_id, id, code, name, type) VALUES ('${mine}', '${randomUUID()}', '880', 'x', 'equity')`);
  assert.ok('id' in (await saveCoding(server, mine, before, [split[0]!, { account: '880', amount: '-15.00', tax: 'zero_purchase' }], who)));
  const offered = await codingChoices(server, mine, next);
  assert.deepEqual(offered && 'accounts' in offered && offered.split?.parts, [
    { account: '400', amount: '10000', tax: 'standard_purchase' },
    { account: '880', amount: '1500', tax: 'zero_purchase' },
  ]);
});

const assistantTokens = () => assistantStore(server, () => who.now, gate(1, 1, 1000));

async function allowed(user: string, name: string, expiresIn = 3600 * 24 * 90) {
  const grant = digestOf(name);
  await assistantTokens().keep('Grant', grant, { account: `${mine}.${user}`, grant, data: { clientId: 'c' }, expiresIn });
  return { grant, assistant: { client: 'c', connection: grant.toString('hex') } };
}

test('a proposal books nothing, one a line, so many for each user, and goes when it expires', async () => {
  const operator = { database: server, tenant: mine, by: 'operator', now: who.now };
  const added = async (name: string) => ((await addUser(operator, { name, provider: 'test', minutes: 30 })) as Issued).user;
  const [user, other] = [await added('Sam'), await added('Lee')];
  const sent = randomUUID();
  await inTenant(`INSERT INTO bank_uploads (tenant_id, id, bank_account_id, source, file_sha256)
    SELECT '${mine}', '${sent}', id, 'file', sha256('proposals') FROM bank_accounts`);
  await inTenant(`INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id)
    SELECT '${mine}', gen_random_uuid(), id, '${sent}' FROM bank_accounts, generate_series(1, ${mostProposals + 1})`);
  await inTenant(`INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency,
    description) SELECT tenant_id, id, bank_account_id, 1, '2025-05-01', -11500, 'NZD', 'x' FROM bank_lines WHERE upload_id = '${sent}'`);
  const [first, extra, ...others] = (await inTenant(`SELECT id FROM bank_lines WHERE upload_id = '${sent}'`)).map((row) => row['id'] as string);
  const assistants = new Map([[user, (await allowed(user, 'sam')).assistant], [other, (await allowed(other, 'lee')).assistant]]);
  const second = (await allowed(user, 'sam again')).assistant;
  const prepare = (at: string, by = user, now = who.now, amount = '-115.00', note?: string, assistant = assistants.get(by)!) => {
    const asked = { tenant: mine, user: by, assistant, line: at, parts: [{ ...parts[0]!, amount }], about: { note } };
    return prepareProposal(server, { ...asked, maxAgeDays: 4, now });
  };
  const count = async (table: string) => (await inTenant(`SELECT count(*)::int AS n FROM ${table}`))[0]!['n'] as number;
  const full = async (at: string) => {
    const over = await prepare(at);
    assert.ok('refused' in over && over.refused[0]!.code === 'too_many_proposals', JSON.stringify(over));
  };
  const booked = await count('postings');

  assert.ok('refused' in (await prepare(first!, user, who.now, '-1.00')));
  assert.equal(await count('assistant_proposals'), 0);
  assert.ok('entry' in (await prepare(first!)));
  await inTenant(`INSERT INTO assistant_proposals
    (tenant_id, id, line_id, user_id, assistant_id, connection, parts, plan, prepared_at, expires_at)
    SELECT p.tenant_id, gen_random_uuid(), l.id, p.user_id, p.assistant_id, p.connection, p.parts, p.plan, p.prepared_at, p.expires_at
    FROM assistant_proposals p, bank_lines l WHERE l.id IN (${others.map((id) => `'${id}'`).join()})`);
  const later = new Date(who.now.getTime() + 60_000);
  const written = async () => count("events WHERE action = 'proposal_prepared' AND assistant_id IS NOT NULL");
  const again = await prepare(first!, user, later);
  assert.ok('expires' in again && again.expires === new Date(who.now.getTime() + proposalDays * 86_400_000).toISOString());
  assert.equal(await written(), 1);
  assert.ok('entry' in (await prepare(first!, user, later, '-115.00', undefined, second)));
  assert.ok('entry' in (await prepare(first!, user, later, '-115.00', 'changed')));
  assert.equal(await count("assistant_proposals WHERE note = 'changed'"), 1);
  await full(extra!);
  assert.ok('entry' in (await prepare(extra!, other)));
  await full(extra!);
  assert.equal(await count(`assistant_proposals WHERE user_id = '${other}'`), 1);
  assert.ok('entry' in (await prepare(first!, other)));
  assert.equal(await count('assistant_proposals'), mostProposals + 1);
  assert.ok('entry' in (await prepare(extra!, user, new Date(who.now.getTime() + proposalDays * 86_400_000))));
  assert.equal(await count('assistant_proposals'), 1);
  assert.equal(await count('postings'), booked);
  assert.equal(await written(), 6);
});

test('a proposal goes when the connection it came over ends', async () => {
  const operator = { database: server, tenant: mine, by: 'operator', now: who.now };
  const { user } = (await addUser(operator, { name: 'Kit', provider: 'test', minutes: 30 })) as Issued;
  const [line] = (await inTenant('SELECT line_id FROM assistant_proposals')).map((row) => row['line_id'] as string);
  await inTenant('DELETE FROM assistant_proposals');
  const count = async () => (await inTenant('SELECT FROM assistant_proposals')).length;
  const proposing = async (name: string) => {
    const { grant, assistant } = await allowed(user, name);
    const asked = { tenant: mine, user, assistant, line: line!, parts, about: {}, maxAgeDays: 4, now: who.now };
    assert.ok('entry' in (await prepareProposal(server, asked)));
    assert.equal(await count(), 1);
    return { grant, id: assistant.connection };
  };

  const withdrawn = await proposing('withdrawn');
  const why = { tenant: mine, by: { user }, now: who.now, why: 'by_user' as const };
  assert.equal(await server.withTenant(mine, (client) => withdraw(client, why, { id: withdrawn.id })), 1);
  assert.equal(await count(), 0);
  const revoked = await allowed(user, 'revoked');
  await assistantTokens().end(revoked.grant, 'revoked');
  for (const { assistant } of [revoked, await allowed(user, 'run out', -1)]) {
    const asked = { tenant: mine, user, assistant, line: line!, parts, about: {}, maxAgeDays: 4, now: who.now };
    const refused = await prepareProposal(server, asked);
    assert.ok('refused' in refused && refused.refused[0]!.code === 'connection_ended');
  }
  const { assistant } = await allowed(user, 'sam only');
  const asked = { tenant: mine, user: randomUUID(), assistant, line: line!, parts, about: {}, maxAgeDays: 4, now: who.now };
  const borrowed = await prepareProposal(server, asked);
  assert.ok('refused' in borrowed && borrowed.refused[0]!.code === 'connection_ended');
  await assistantTokens().end((await proposing('ended')).grant, 'reused');
  assert.equal(await count(), 0);
  await proposing('disabled');
  assert.equal(await disableUser(operator, user), undefined);
  assert.equal(await count(), 0);
});

test('a person confirms a proposal as it was shown or rejects it, and only while its connection holds', async () => {
  const operator = { database: server, tenant: mine, by: 'operator', now: who.now };
  const { user } = (await addUser(operator, { name: 'Jo', provider: 'test', minutes: 30 })) as Issued;
  const [first, second] = (await inTenant(`SELECT l.id FROM bank_lines l JOIN bank_uploads u ON u.tenant_id = l.tenant_id
    AND u.id = l.upload_id WHERE u.file_sha256 = sha256('proposals') LIMIT 2`)).map((row) => row['id'] as string);
  const count = async (table: string) => (await inTenant(`SELECT count(*)::int AS n FROM ${table}`))[0]!['n'] as number;
  const prepare = async (line: string, assistant: { client: string; connection: string }, note?: string, now = who.now, contact?: { name: string }) => {
    const asked = { tenant: mine, user, assistant, line, parts, about: { note, contact }, maxAgeDays: 4, now };
    assert.ok('entry' in (await prepareProposal(server, asked)));
    const [row] = await inTenant(`SELECT id, plan FROM assistant_proposals WHERE line_id = '${line}' AND posting_id IS NULL`);
    return { proposal: row!['id'] as string, seen: row!['plan'] as string };
  };
  const confirm = async (shown: { proposal: string; seen: string }, more: Partial<Confirming> = {}) => {
    const asked = { tenant: mine, user, ...shown, maxAgeDays: 4, now: who.now, permits: () => true, ...more };
    const result = await confirmProposal(server, asked);
    return 'refused' in result ? result.refused[0]!.code : result.coding.state;
  };
  const connection = await allowed(user, 'jo');
  const booked = await count('postings');

  const replaced = await prepare(first!, connection.assistant);
  const shown = await prepare(first!, connection.assistant, 'replaced');
  assert.equal(await confirm(replaced), 'proposal_changed');
  assert.equal(await confirm({ ...shown, seen: replaced.seen }), 'plan_changed');
  assert.equal(await confirm(shown, { user: randomUUID() }), 'proposal_changed');
  assert.equal(await confirm(shown, { tenant: theirs }), 'proposal_changed');
  assert.equal(await confirm(shown, { permits: () => false }), 'assistant_not_allowed');
  assert.equal(await confirm(shown, { now: new Date(who.now.getTime() + 8 * 86_400_000) }), 'proposal_changed');
  const short = await allowed(user, 'jo for an hour', 3600);
  const used = { account: `${mine}.${user}`, grant: short.grant, data: {}, expiresIn: 3600 };
  await assistantTokens().keep('AccessToken', digestOf('jo uses it'), used);
  const brief = await prepare(second!, short.assistant, undefined, who.now, { name: 'Later Supplies' });
  assert.equal(await confirm({ ...brief, seen: 'other' }), 'plan_changed');
  assert.equal(await confirm(brief, { now: new Date(who.now.getTime() + 7_200_000) }), 'connection_ended');
  assert.equal(await count('postings'), booked);

  const asked = { tenant: mine, user, maxAgeDays: 4, now: who.now, permits: () => true };
  const listed = await waitingProposals(server, asked);
  const whole = ({ proposal, seen }: typeof shown) => [proposal, seen, seen, 0];
  assert.deepEqual(
    listed.map(({ id, plan, coding, problems }) => [id, plan, coding?.plan, problems.length]).sort(),
    [whole(shown), whole(brief)].sort(),
  );
  const mineShown = listed.find(({ id }) => id === shown.proposal)!;
  const use = (stopped: string) => inTenant(`UPDATE accounts SET stopped_at = ${stopped} WHERE code = '400'`);
  await use('now()');
  assert.equal(await confirm(shown), 'account_stopped');
  assert.deepEqual((await waitingProposals(server, asked)).map(({ problems }) => problems.map((problem) => problem.code)), [['account_stopped'], ['account_stopped']]);
  await use('NULL');
  assert.deepEqual([mineShown.assistant, mineShown.coding!.note, mineShown.line.id], [connection.assistant.client, 'replaced', first]);
  assert.deepEqual(await waitingProposals(server, { ...asked, user: randomUUID() }), []);
  assert.deepEqual(await waitingProposals(server, { ...asked, tenant: theirs }), []);
  assert.deepEqual(await waitingProposals(server, { ...asked, now: new Date(who.now.getTime() + 8 * 86_400_000) }), []);
  const blocked = async (more: object) => {
    const found = await waitingProposals(server, { ...asked, ...more });
    return found.find(({ id }) => id === brief.proposal)!.problems.map(({ code }) => code);
  };
  assert.deepEqual(await blocked({ now: new Date(who.now.getTime() + 7_200_000) }), ['connection_ended']);
  assert.deepEqual(await blocked({ permits: () => false }), ['assistant_not_allowed']);

  await inTenant(`INSERT INTO contacts (tenant_id, id, name, email, country, address_lines, tax_number, changed_at)
    VALUES ('${mine}', '${randomUUID()}', 'Later Supplies', '', '', '{}', '', 1)`);
  const moved = (await waitingProposals(server, asked)).find(({ id }) => id === brief.proposal)!;
  assert.deepEqual([moved.plan, moved.problems.map(({ code }) => code)], [brief.seen, ['books_moved']]);
  assert.equal(await confirm(brief), 'plan_changed');

  const rejected = { tenant: mine, user, proposal: brief.proposal, now: who.now };
  assert.equal((await rejectProposal(server, { ...rejected, user: randomUUID() }))?.refused[0]!.code, 'proposal_changed');
  assert.equal(await rejectProposal(server, rejected), undefined);
  assert.equal((await rejectProposal(server, rejected))?.refused[0]!.code, 'proposal_changed');

  const twice = await Promise.all([confirm(shown), confirm(shown)]);
  assert.deepEqual(twice.sort(), ['pending', 'proposal_changed']);
  assert.deepEqual(await waitingProposals(server, asked), []);
  const kept = { tenant: mine, user, proposal: shown.proposal, now: who.now };
  assert.equal((await rejectProposal(server, kept))?.refused[0]!.code, 'proposal_changed');
  assert.equal(await count('postings'), booked + 1);
  assert.equal(await count(`assistant_proposals WHERE id = '${shown.proposal}' AND posting_id IS NOT NULL`), 1);
  assert.equal((await lineCoding(server, mine, first!))?.coding?.note, 'replaced');
  for (const action of ['proposal_confirmed', 'proposal_rejected']) {
    assert.equal(await count(`events WHERE action = '${action}' AND user_id = '${user}' AND assistant_id IS NOT NULL`), 1);
  }
  await assert.rejects(inTenant(`DELETE FROM assistant_proposals WHERE id = '${shown.proposal}'`), /on assistant_proposals is not allowed/);
  await assert.rejects(inTenant(`UPDATE assistant_proposals SET posting_id = NULL, confirmed_at = NULL
    WHERE id = '${shown.proposal}'`), /on assistant_proposals is not allowed/);
  const later = new Date(who.now.getTime() + 8 * 86_400_000);
  await prepare(second!, connection.assistant);
  const overtaken = await prepare(second!, connection.assistant, 'after the first ran out', later);
  assert.equal(await count(`assistant_proposals WHERE user_id = '${user}'`), 2);
  const byHand = { by: { user }, now: who.now, maxAgeDays: 4 };
  assert.ok('key' in (await saveCoding(server, mine, second!, parts, byHand, {})));
  assert.equal(await confirm(overtaken), 'coded');
  const still = await waitingProposals(server, { ...asked, now: later });
  assert.deepEqual(
    still.map(({ id, coding, problems }) => [id, coding, problems.map(({ code }) => code)]),
    [[overtaken.proposal, null, ['coded', 'connection_ended']]],
  );
  assert.equal(await count(`assistant_proposals WHERE id = '${overtaken.proposal}' AND posting_id IS NULL`), 1);
  const exported: Buffer[] = [];
  await snapshot(server, mine, who.now, async (chunks) => {
    for await (const chunk of chunks) exported.push(chunk);
  });
  const zipped = entries(Buffer.concat(exported));
  const manifest = JSON.parse(zipped.get('manifest.json')!.toString());
  const proposals = manifest.tables.find((one: { table: string }) => one.table === 'assistant_proposals');
  const csv = zipped.get(proposals.files[0].name)!.toString();
  assert.equal(proposals.rows, 1);
  assert.ok(csv.includes(shown.proposal) && !csv.includes(overtaken.proposal));
  assert.equal(await disableUser(operator, user), undefined);
  assert.equal(await count(`assistant_proposals WHERE user_id = '${user}'`), 1);
});

test('an item dated in a locked period keeps that date beside the first open day it is booked on, once', async () => {
  const locked = { lockedThrough: '2024-06-30', bookOn: '2024-07-01' };
  const journal = {
    id: randomUUID(),
    date: '2024-06-15',
    reason: 'Found late',
    lines: [
      { account: '400', side: 'debit' as const, amount: '9.20', tax: 'standard_purchase', supplyInfo: 'held' },
      { account: '820', side: 'credit' as const, amount: '9.20' },
    ],
  };
  const by = { operator: 'sam' };
  const book = (late: object) =>
    bookJournal(server, { tenant: mine, by, journal, now: new Date(), save: true, late });
  const unnamed = await book({ lockedThrough: locked.lockedThrough });
  assert.equal('refused' in unnamed && unnamed.refused[0].code, 'period_locked');
  const first = await book(locked);
  assert.ok('posting' in first);
  assert.equal(first.moved?.result, true);
  const again = await book({ lockedThrough: '2024-07-31', bookOn: '2024-07-01' });
  assert.ok('posting' in again);
  assert.deepEqual([again.posting, again.moved], [first.posting, first.moved]);
  await inTenant(`INSERT INTO accounts (tenant_id, id, code, name, type)
    VALUES ('${mine}', '${randomUUID()}', '835', 'x', 'liability')`);
  const between = journal.lines.map((entry) => ({ account: entry.side === 'debit' ? '835' : '820', side: entry.side, amount: '5.00' }));
  between[1] = { ...between[1]!, tax: 'outside' } as (typeof between)[number];
  const dry = await bookJournal(server, {
    tenant: mine,
    by,
    journal: { ...journal, id: randomUUID(), date: '2024-06-20', lines: between },
    now: new Date(),
    save: false,
    late: locked,
  });
  assert.ok(!('refused' in dry), JSON.stringify(dry, (_, value) => String(value)));
  assert.deepEqual([dry.posting, dry.moved], [undefined, { booking: { date: '2024-07-01', trueDate: '2024-06-20' }, result: false }]);
  const listed = await readJournals(server, mine);
  const days = listed.map((entry) => entry.date);
  assert.deepEqual(days, days.toSorted().reverse());
  const ids = listed.map((entry) => entry.id);
  const next = await readJournals(server, mine, { before: journal.id });
  assert.deepEqual(next.map((entry) => entry.id), ids.slice(ids.indexOf(journal.id) + 1));
  const key = journalKey(journal.id);
  const dates = (external: string) =>
    inTenant(`SELECT posting_date::text AS booked, true_date::text AS dated FROM postings WHERE external_id = '${external}'`);
  assert.deepEqual(await dates(key), [{ booked: '2024-07-01', dated: '2024-06-15' }]);
  assert.equal((await readJournals(server, mine, { id: journal.id }))[0].date, '2024-06-15');
  await inTenant(`UPDATE postings SET state = 'booked', entry_id = 'late-entry' WHERE external_id = '${key}'`);
  const previewed = await planUndo(server, mine, journal.id, { lockedThrough: '2024-07-31', bookOn: '2024-08-01' });
  assert.deepEqual(previewed, { moved: { bookedOn: '2024-08-01', gst: { periodEnd: '2024-09-30', filed: false } } });
  const original = await planReversal(server, mine, key);
  assert.ok(!('refused' in original));
  const undo = (late: object) => saveReversal(server, mine, original, undefined, late);
  const unnamedUndo = await undo({ lockedThrough: '2024-07-31' });
  assert.equal(typeof unnamedUndo !== 'string' && unnamedUndo.refused[0].code, 'period_locked');
  const reversal = await undo({ lockedThrough: '2024-07-31', bookOn: '2024-08-01' });
  assert.equal(typeof reversal, 'string');
  assert.equal(await undo({ lockedThrough: '2024-08-31' }), reversal);
  assert.deepEqual(await dates(`${key}/void`), [{ booked: '2024-08-01', dated: '2024-07-01' }]);
  assert.deepEqual(
    await inTenant(`SELECT d.due_date::text AS due, d.tax::text AS tax FROM tax_dues d JOIN postings p
      ON p.tenant_id = d.tenant_id AND p.id = d.posting_id WHERE p.external_id LIKE '${key}%' ORDER BY d.tax`),
    [{ due: '2024-06-15', tax: '-120' }, { due: '2024-06-15', tax: '120' }],
  );
  const same = `INSERT INTO postings (tenant_id, id, kind, external_id, posting_date, true_date)
    VALUES ('${mine}', '${randomUUID()}', 'journal', 'same-day', '2024-07-01', '2024-07-01')`;
  await assert.rejects(inTenant(same), /postings_true_date/);
  await assert.rejects(inTenant(`UPDATE postings SET true_date = '2024-01-01' WHERE external_id = '${key}/void'`), /permission denied/);
});

test('a bank line dated in a locked period is coded on the first open day and keeps its date for GST', async () => {
  const found = randomUUID();
  await inTenant(`INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id)
    SELECT tenant_id, '${found}', bank_account_id, upload_id FROM bank_lines WHERE id = '${line}'`);
  await inTenant(`INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency,
      description) SELECT tenant_id, '${found}', bank_account_id, 1, '2024-06-20', -11500, 'NZD', 'x'
      FROM bank_line_versions WHERE line_id = '${line}'`);
  const late = { lockedThrough: '2024-06-30', bookOn: '2024-07-01' };
  const unnamed = await saveCoding(server, mine, found, parts, { ...who, late: { lockedThrough: late.lockedThrough } });
  assert.equal('refused' in unnamed && unnamed.refused[0].code, 'period_locked');
  const asked = { tenant: mine, line: found, parts, maxAgeDays: 4 };
  const shown = await shownPlan(server, { ...asked, late: { lockedThrough: late.lockedThrough } });
  assert.ok(!('refused' in shown), JSON.stringify(shown));
  assert.deepEqual(shown.moved, { bookedOn: '2024-07-01', gst: { periodEnd: '2024-09-30', filed: false } });
  const outside = [{ account: '835', amount: '-115.00', tax: 'outside' }];
  const untaxed = await shownPlan(server, { ...asked, parts: outside, late: { lockedThrough: late.lockedThrough } });
  assert.ok(!('refused' in untaxed), JSON.stringify(untaxed));
  assert.deepEqual(untaxed.moved, { bookedOn: '2024-07-01' });
  const seen = async (day: string, what: string, yearFrom = '2024-04-01') => {
    const rows = await server.withTenant(mine, (client) => seenReasons(client, mine, day, 'NZD', yearFrom));
    const bank = rows.filter((row) => row.code === '100' && row.what === what);
    return bank.map((row) => [row.earlierYear, row.amount] as const);
  };
  const total = async (day: string, what: string) =>
    (await seen(day, what)).reduce((sum, row) => sum + row[1], 0n);
  const split = async (yearFrom: string, day = '2024-06-30') => (await seen(day, 'later', yearFrom)).map(([earlier]) => earlier);
  const unbookedBefore = await total('2024-07-31', 'unbooked');
  const saved = await saveCoding(server, mine, found, parts, { ...who, late, seen: shown.plan });
  assert.ok('key' in saved, JSON.stringify(saved));
  assert.deepEqual(
    await inTenant(`SELECT p.posting_date::text AS booked, p.true_date::text AS dated, d.due_date::text AS due
      FROM postings p JOIN tax_dues d ON d.tenant_id = p.tenant_id AND d.posting_id = p.id WHERE p.id = '${saved.id}'`),
    [{ booked: '2024-07-01', dated: '2024-06-20', due: '2024-06-20' }],
  );
  const listed = async (day: string) => {
    const rows = await server.withTenant(mine, (client) => lateRows(client, mine, day));
    return rows.filter((row) => row.bank && row.date === '2024-06-20').map((row) => [row.bookedOn, row.debit]);
  };
  assert.deepEqual(await listed('2024-06-30'), [['2024-07-01', '-11500']]);
  const named = await server.withTenant(mine, (client) => seenReasons(client, mine, '2024-06-30', 'NZD', '2024-04-01'));
  assert.deepEqual(named.filter(({ key, code }) => key === saved.id && code === '100').map(({ what, of }) => [what, of]), [['later', 'bank entry of 2024-06-20']]);
  const links = await server.withTenant(mine, (client) => causeLinks(client, mine, [{ what: 'later', found: [{ key: saved.id, of: '' }], parts: [] }]));
  const [{ account }] = await inTenant(`SELECT bank_account_id AS account FROM bank_lines WHERE id = '${found}'`);
  assert.deepEqual([...links], [[saved.id, { to: 'line', id: found, account }]]);
  assert.deepEqual(await listed('2024-06-20'), [['2024-07-01', '-11500']]);
  assert.deepEqual([await listed('2024-06-19'), await listed('2024-07-01')], [[], []]);
  const again = await saveCoding(server, mine, found, parts, { ...who, late: { ...late, lockedThrough: '2024-07-31' } });
  assert.equal('refused' in again && again.refused[0].code, 'coded');
  const taxed = await server.withTenant(mine, (client) => lateRows(client, mine, '2024-06-30'));
  assert.ok(taxed.some((row) => row.role === 'tax' && row.date === '2024-06-20'));
  assert.equal(await total('2024-07-31', 'unbooked'), unbookedBefore + 11500n);
  const uncodedBefore = await total('2024-06-30', 'uncoded');
  for (const [column, value] of [['position', 'NULL'], ['held', 'true'], ['excluded_reason', `'x'`], ['removed_at', 'now()'], ['gone_at', 'now()']]) {
    const other = randomUUID();
    await inTenant(`INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id, ${column})
      SELECT tenant_id, '${other}', bank_account_id, upload_id, ${value} FROM bank_lines WHERE id = '${line}'`);
    await inTenant(`INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency,
        description) SELECT tenant_id, '${other}', bank_account_id, 1, '2024-06-25', -700, 'NZD', 'x'
        FROM bank_line_versions WHERE line_id = '${line}'`);
    assert.equal(await total('2024-06-30', 'uncoded'), uncodedBefore + 700n, column);
  }
  const abroad = randomUUID();
  await inTenant(`INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id)
    SELECT tenant_id, '${abroad}', bank_account_id, upload_id FROM bank_lines WHERE id = '${line}'`);
  await inTenant(`INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency,
      description) SELECT tenant_id, '${abroad}', bank_account_id, 1, '2024-06-25', -300, 'USD', 'x'
      FROM bank_line_versions WHERE line_id = '${line}'`);
  assert.equal(await total('2024-06-30', 'uncoded'), uncodedBefore + 700n);
  const inDollars = await server.withTenant(mine, (client) => seenReasons(client, mine, '2024-06-30', 'USD', '2024-04-01'));
  assert.deepEqual(inDollars, [{ what: 'uncoded', code: '100', earlierYear: false, amount: 300n }]);
  assert.equal((await total('2024-06-25', 'uncoded')) - (await total('2024-06-24', 'uncoded')), 700n);
  assert.deepEqual([await split('2024-04-01', '2024-06-19'), await split('2024-04-01', '2024-07-01')], [[], []]);
  assert.deepEqual([await split('2024-04-01', '2024-06-20'), await split('2024-06-20', '2024-06-20')], [[false], [false]]);
  const unbooked = async (yearFrom: string) => (await seen('2024-07-31', 'unbooked', yearFrom)).map(([earlier]) => earlier);
  assert.deepEqual([await unbooked('2024-04-01'), await unbooked('2024-07-01')], [[false], [true]]);
  const early = randomUUID();
  await inTenant(`INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id)
    SELECT tenant_id, '${early}', bank_account_id, upload_id FROM bank_lines WHERE id = '${line}'`);
  await inTenant(`INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency,
      description) SELECT v.tenant_id, '${early}', v.bank_account_id, 1, b.first_date - 1, -900, 'NZD', 'x'
      FROM bank_line_versions v JOIN bank_accounts b ON b.tenant_id = v.tenant_id AND b.id = v.bank_account_id
      WHERE v.line_id = '${line}'`);
  assert.equal(await total('2024-06-30', 'uncoded'), uncodedBefore + 700n);
  const released = randomUUID();
  await inTenant(`INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id)
    SELECT tenant_id, '${released}', bank_account_id, upload_id FROM bank_lines WHERE id = '${line}'`);
  await inTenant(`INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency,
      description) SELECT tenant_id, '${released}', bank_account_id, 1, '2024-06-26', -11500, 'NZD', 'x'
      FROM bank_line_versions WHERE line_id = '${line}'`);
  const coded = await saveCoding(server, mine, released, parts, { ...who, late });
  assert.ok('id' in coded, JSON.stringify(coded));
  assert.equal(await total('2024-06-30', 'uncoded'), uncodedBefore + 700n);
  await settle(coded.id, 'refused');
  assert.equal(await total('2024-06-30', 'uncoded'), uncodedBefore + 700n + 11500n);
  assert.deepEqual([await split('2024-07-01'), await split('2024-04-01')], [[true], [false]]);
  assert.deepEqual(await server.withTenant(theirs, (client) => seenReasons(client, theirs, '2024-06-30', 'NZD', '2024-04-01')), []);
  const laterBefore = await total('2024-06-30', 'later');
  const laterNextDay = await total('2024-07-01', 'later');
  const undone = randomUUID();
  await server.withTenant(mine, async (client) => {
    await client.query(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date, true_date, reverses_posting_id)
      VALUES ('${mine}', '${undone}', 'reversal', 'seen-undone', '2024-07-02', '2024-06-21', '${saved.id}')`);
    await client.query(`INSERT INTO posting_lines SELECT (jsonb_populate_record(l, jsonb_build_object('posting_id',
      '${undone}', 'side', CASE l.side WHEN 'debit' THEN 'credit' ELSE 'debit' END))).*
      FROM posting_lines l WHERE l.posting_id = '${saved.id}'`);
  });
  assert.equal(await total('2024-06-30', 'later'), laterBefore - 11500n);
  assert.equal(await total('2024-07-01', 'later'), laterNextDay - 11500n);
  await settle(undone, 'refused');
  assert.equal(await total('2024-06-30', 'later'), laterBefore);
  for (const kind of ['bank', 'journal']) {
    const refusedPosting = randomUUID();
    await server.withTenant(mine, async (client) => {
      await client.query(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date, true_date)
        VALUES ('${mine}', '${refusedPosting}', '${kind}', 'seen-refused-${kind}', '2024-07-01', '2024-06-20')`);
      await client.query(`INSERT INTO posting_lines SELECT (jsonb_populate_record(l, '{"posting_id": "${refusedPosting}"}')).*
        FROM posting_lines l WHERE l.posting_id = '${saved.id}'`);
    });
    await settle(refusedPosting, 'refused');
  }
  assert.equal(await total('2024-07-31', 'unbooked'), unbookedBefore + 11500n);
  await inTenant(`UPDATE postings SET state = 'conflicted' WHERE id = '${saved.id}'`);
  assert.deepEqual(await listed('2024-06-30'), []);
  const laterAfter = await total('2024-06-30', 'later');
  assert.equal(laterAfter, laterBefore - 11500n);
  assert.equal(await total('2024-07-31', 'unbooked'), unbookedBefore);
  const corrected = randomUUID();
  const uncoded = await total('2024-06-30', 'uncoded');
  await inTenant(`INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id)
    SELECT tenant_id, '${corrected}', bank_account_id, upload_id FROM bank_lines WHERE id = '${line}'`);
  for (const [number, day, amount] of [[1, '2024-06-26', -500], [2, '2024-06-26', -600], [3, '2024-07-01', -600]] as const) {
    await inTenant(`INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency,
        description) SELECT tenant_id, '${corrected}', bank_account_id, ${number}, '${day}', ${amount}, 'NZD', 'x'
        FROM bank_line_versions WHERE line_id = '${line}' AND number = 1`);
    assert.equal(await total('2024-06-30', 'uncoded'), uncoded + [500n, 600n, 0n][number - 1]!);
  }
});

test('a proposal for a locked date lists the first open day and is confirmed only when that day is named', async () => {
  const found = randomUUID();
  await inTenant(`INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id)
    SELECT tenant_id, '${found}', bank_account_id, upload_id FROM bank_lines WHERE id = '${line}'`);
  await inTenant(`INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency,
      description) SELECT tenant_id, '${found}', bank_account_id, 1, '2024-06-20', -11500, 'NZD', 'x'
      FROM bank_line_versions WHERE line_id = '${line}'`);
  const operator = { database: server, tenant: mine, by: 'operator', now: who.now };
  const { user } = (await addUser(operator, { name: 'Lou', provider: 'test', minutes: 30 })) as Issued;
  const { assistant } = await allowed(user, 'lou');
  const about = {};
  assert.ok('entry' in (await prepareProposal(server, { tenant: mine, user, assistant, line: found, parts, about, maxAgeDays: 4, now: who.now })));
  const asked = { tenant: mine, user, maxAgeDays: 4, now: who.now, permits: () => true };
  const late = { lockedThrough: '2024-06-30' };
  const [listed] = await waitingProposals(server, { ...asked, late });
  assert.deepEqual([listed!.coding!.plan, listed!.problems], [listed!.plan, []]);
  assert.equal(listed!.coding!.moved!.bookedOn, '2024-07-01');
  const confirm = async (on: { bookOn?: string }) => {
    const shown = { proposal: listed!.id, seen: listed!.plan, late: { ...late, ...on } };
    const result = await confirmProposal(server, { ...asked, ...shown });
    return 'refused' in result ? result.refused[0]!.code : result.coding.state;
  };
  assert.equal(await confirm({}), 'period_locked');
  assert.equal(await confirm({ bookOn: '2024-07-01' }), 'pending');
  assert.deepEqual(
    await inTenant(`SELECT p.posting_date::text AS booked, p.true_date::text AS dated FROM postings p
      JOIN assistant_proposals a ON a.tenant_id = p.tenant_id AND a.posting_id = p.id WHERE a.id = '${listed!.id}'`),
    [{ booked: '2024-07-01', dated: '2024-06-20' }],
  );
});

test('a coding booked late is undone on the first open day, after a dry run that says so', async () => {
  const found = randomUUID();
  await inTenant(`INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id)
    SELECT tenant_id, '${found}', bank_account_id, upload_id FROM bank_lines WHERE id = '${line}'`);
  await inTenant(`INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency,
      description) SELECT tenant_id, '${found}', bank_account_id, 1, '2024-06-20', -11500, 'NZD', 'x'
      FROM bank_line_versions WHERE line_id = '${line}'`);
  const late = { lockedThrough: '2024-06-30', bookOn: '2024-07-01' };
  const saved = await saveCoding(server, mine, found, parts, { ...who, late });
  assert.ok('key' in saved, JSON.stringify(saved));
  await inTenant(`UPDATE postings SET state = 'booked', entry_id = 'late-line' WHERE id = '${saved.id}'`);
  const undo = { tenant: mine, line: found, key: saved.key, late: { lockedThrough: '2024-07-31' } };
  assert.deepEqual(await planCodingUndo(server, undo), {
    moved: { bookedOn: '2024-08-01', gst: { periodEnd: '2024-09-30', filed: false } },
  });
  const user = randomUUID();
  await inTenant(`INSERT INTO users (tenant_id, id, name) VALUES ('${mine}', '${user}', 'Ari')`);
  const unnamedUndo = await submitUndo(server, { ...undo, user });
  assert.equal(unnamedUndo && 'refused' in unnamedUndo && unnamedUndo.refused[0].code, 'period_locked');
  const named = { ...undo, user, late: { ...undo.late, bookOn: '2024-08-01' } };
  assert.deepEqual(await submitUndo(server, named), { undo: { state: 'pending' } });
  assert.deepEqual(
    await inTenant(`SELECT posting_date::text AS booked, true_date::text AS dated FROM postings
      WHERE reverses_posting_id = '${saved.id}'`),
    [{ booked: '2024-08-01', dated: '2024-07-01' }],
  );
  await inTenant(`UPDATE postings SET state = 'booked', entry_id = 'late-undo' WHERE reverses_posting_id = '${saved.id}'`);
  assert.deepEqual(await planCodingUndo(server, undo), {});
});

test('a waiting draft bill and a held invoice are seen, and no other draft or delivery', async () => {
  const tenant = randomUUID();
  await inTenant(`INSERT INTO books VALUES ('${tenant}', 'drafted', 'NZ', 'NZD', 'Pacific/Auckland')`, tenant);
  await inTenant(`INSERT INTO balance_dates (tenant_id, starts_on, month) VALUES ('${tenant}', '1900-01-01', 3)`, tenant);
  for (const [account, type, role] of [['400', 'expense', 'NULL'], ['610', 'asset', "'receivable'"], ['800', 'liability', "'payable'"], ['821', 'liability', "'tax_pending'"]]) {
    await inTenant(`INSERT INTO accounts (tenant_id, id, code, name, type, role)
      VALUES ('${tenant}', gen_random_uuid(), '${account}', 'x', '${type}', ${role})`, tenant);
  }
  assert.equal(await setTax(server, tenant, given, { by: 'tester', now: new Date() }), true);
  const draft = async (number: string, change: object = {}) => {
    const id = randomUUID();
    const lines = [{ account: '400', amount: '57500', taxCode: 'standard_purchase' }];
    const fields = readFields({ supplier: 'Landlord', number, date: '2024-06-10', lines, ...change });
    assert.ok('draft' in (await createDraft(server, tenant, id, fields!, who)));
    return id;
  };
  await draft('1');
  await draft('2', { date: '2024-07-01' });
  await draft('3', { lines: [{ amount: '100' }] });
  await draft('4', { currency: 'USD' });
  const discarded = await draft('5');
  await inTenant(`UPDATE bill_drafts SET discarded_at = now() WHERE id = '${discarded}'`, tenant);
  const held = async (invoiceId: string, reason: 'UNKNOWN_GATEWAY' | 'NUMBER_IN_USE' = 'UNKNOWN_GATEWAY') => {
    const body = { invoice: { total: { amount: '23000', currency: 'NZD' }, billing_date: '2024-06-15' }, payments: [], credit_notes: [], applied_credits: [], refunds: [] };
    const content = { hash: invoiceId, fields: 'f', closed: false, payments: {} };
    await server.withTenant(tenant, (client) =>
      keepDelivery(client, tenant, 'caller', { invoiceId, sentAt: 1n, contact: { sourceId: 'c', changedAt: 1n, name: 'x', email: '', country: 'NZ', addressLines: [], taxNumber: '' }, content }, JSON.stringify(body), async () => reason),
    );
  };
  await held('held-1');
  await held('held-2', 'NUMBER_IN_USE');
  const approved = await draft('A-9', { supplier: 'Power', date: '2024-06-11' });
  assert.deepEqual(await approveDraft(server, null, tenant, { id: approved, revision: 1, supplyInfo: 'held' }, who), { id: approved });
  await draft('a-9', { supplier: 'Power' });
  await held('held-3');
  await inTenant(`INSERT INTO documents SELECT (jsonb_populate_record(d, '{"id": "${randomUUID()}", "kind": "invoice",
    "source_id": "held-3"}')).* FROM documents d WHERE d.id = '${approved}'`, tenant);
  const seen = await server.withTenant(tenant, (client) => seenReasons(client, tenant, '2024-06-30', 'NZD', '2024-04-01'));
  const waiting = seen.filter(({ what }) => what !== 'unbooked');
  assert.deepEqual(waiting.map(({ what, code, amount }) => `${what} ${code} ${amount}`), [
    'draft 400 -50000',
    'draft 821 -7500',
    'draft 800 57500',
    'held 610 -23000',
  ]);
  const unpaid = (to = '2024-06-30') => server.withTenant(tenant, async (client) => {
    const open = (await client.query(openOn, [tenant, '2024-06-30'])).rows.filter(({ id }) => id === approved);
    return (await missingReasons(client, tenant, to, 'NZD', '2024-04-01', open)).map(({ code, amount }) => `${code} ${amount}`);
  });
  assert.deepEqual(await unpaid(), []);
  const [booking] = await inTenant(`SELECT id FROM postings WHERE external_id = 'acc:bill/${approved}/1'`, tenant);
  await postingStore(server, tenant).settle(booking!.id, { state: 'booked', entryId: 'approved-bill' });
  assert.deepEqual(await unpaid(), ['400 50000', '800 -57500', '821 7500']);
  assert.deepEqual(await unpaid('2024-06-10'), []);
  const reversal = randomUUID();
  await inTenant(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date, reverses_posting_id)
    VALUES ('${tenant}', '${reversal}', 'reversal', 'acc:bill/${approved}/1/void', '2024-06-20', '${booking!.id}')`, tenant);
  await postingStore(server, tenant).settle(reversal, { state: 'booked', entryId: 'undone-bill' });
  assert.deepEqual(await unpaid(), []);
});

test('an account that becomes a bank account or gets a use loses only the general line chosen for it', async () => {
  for (const [code, line] of [['150', 'other_current_assets'], ['151', 'term_deposits'], ['152', 'other_current_assets']]) {
    await inTenant(`INSERT INTO accounts (tenant_id, id, code, name, type, report_line) VALUES ('${mine}', gen_random_uuid(), '${code}', 'Savings', 'asset', '${line}')`);
  }
  const by = { operator: 'tester' };
  for (const code of ['150', '151']) {
    const added = await addBankAccount(server, mine, { code, label: code, mapping: {} } as unknown as NewBankAccount, by);
    assert.ok('id' in added, JSON.stringify(added));
  }
  assert.equal(await setRole(server, mine, { code: '152', role: 'receivable' }, { by, now: new Date() }), true);
  assert.deepEqual(await inTenant(`SELECT code, report_line FROM accounts WHERE code IN ('150', '151', '152') ORDER BY code`), [
    { code: '150', report_line: null },
    { code: '151', report_line: 'term_deposits' },
    { code: '152', report_line: null },
  ]);
});

test('a usual code is offered for an account not coded yet, and not for one on its line by name alone', async () => {
  const [coding, asking] = [randomUUID(), randomUUID()];
  for (const id of [coding, asking]) {
    await inTenant(`INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id)
      SELECT tenant_id, '${id}', bank_account_id, upload_id FROM bank_lines WHERE id = '${line}'`);
    await inTenant(`INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency,
        description) SELECT tenant_id, '${id}', bank_account_id, 1, line_date, amount, currency, 'USUAL'
        FROM bank_line_versions WHERE line_id = '${line}'`);
  }
  for (const [code, name] of [['5991', 'Casual wages'], ['5992', 'Crew']] as const) {
    const added = await addAccount(server, mine, { code, name, type: 'expense', reportLine: 'salaries' }, who);
    assert.ok('code' in added, JSON.stringify(added));
  }
  const offered = async () => {
    const found = await codingChoices(server, mine, asking);
    assert.ok(found && 'accounts' in found);
    return found.accounts.filter(({ usual, code }) => usual && code.startsWith('599')).map(({ code }) => code);
  };
  assert.deepEqual(await offered(), ['5992']);
  const fromName = async () => {
    const listed = await reportLineAccounts(server, mine);
    assert.ok('accounts' in listed);
    return listed.accounts.filter((each) => each.fromName).map(({ code }) => code);
  };
  assert.deepEqual(await fromName(), ['5991']);
  assert.deepEqual(await setReportLine(server, mine, { code: '5991', line: 'salaries' }, who), { changed: true });
  assert.deepEqual(await fromName(), []);
  assert.deepEqual(await setReportLine(server, mine, { code: '5991', line: 'salaries' }, who), { changed: false });
  assert.deepEqual(await offered(), ['5991', '5992']);
  const coded = await saveCoding(server, mine, coding, parts.map((part) => ({ ...part, account: '5992' })), who);
  assert.ok('id' in coded, JSON.stringify(coded));
  assert.deepEqual(await offered(), ['5991']);
  await settle(coded.id, 'refused');
  assert.deepEqual(await offered(), ['5991', '5992']);
});

test('an entry is named by its coded line, its bill, its sent invoice or what it reverses, and otherwise not at all', async () => {
  const paid = randomUUID();
  await inTenant(`INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id)
    SELECT tenant_id, '${paid}', bank_account_id, upload_id FROM bank_lines WHERE id = '${line}'`);
  await inTenant(`INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency, description)
    SELECT tenant_id, '${paid}', bank_account_id, 1, line_date, amount, currency, 'NAMED'
      FROM bank_line_versions WHERE line_id = '${line}'`);
  const about = { contact: { name: 'Named Payee' }, note: 'named' };
  const plan = await shownPlan(server, { tenant: mine, line: paid, parts, maxAgeDays: 4, about });
  assert.ok('plan' in plan);
  const coded = await saveCoding(server, mine, paid, parts, { ...who, seen: plan.plan }, about);
  assert.ok('id' in coded, JSON.stringify(coded));
  await settle(coded.id, 'booked');
  const bill = randomUUID();
  await inTenant(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency, source_id) VALUES
    ('${mine}', '${bill}', 'bill', 'n1', '  Named   Supplier ', '2025-01-01', 'NZD', NULL),
    ('${mine}', gen_random_uuid(), 'invoice', 'n2', 'Named Customer', '2025-01-01', 'NZD', 'sender é 7')`);
  const asOwner = (sql: string) => connected('accounting_migrator', async (client) => {
    await client.query(`SELECT set_config('app.tenant_id', '${mine}', false)`);
    await client.query(sql);
  });
  await inTenant(`INSERT INTO sent_invoices (tenant_id, source_id) VALUES ('${mine}', 'sender é 7')`);
  const book = (entry: string, key: string, reverses: string | null = null) => asOwner(
    `INSERT INTO postings (tenant_id, id, kind, external_id, posting_date, state, entry_id, reverses_posting_id)
     VALUES ('${mine}', gen_random_uuid(), '${reverses ? 'reversal' : 'journal'}', '${key}', '2025-01-01', 'booked', '${entry}',
       ${reverses ? `(SELECT id FROM postings WHERE entry_id = '${reverses}')` : 'NULL'})`);
  await book('named-bill', `acc:bill/${bill}/1`);
  await book('named-sent', keyOf('inv', 'sender é 7'));
  await book('named-undone', `acc:bill/${bill}/1/void`, 'named-bill');
  await book('named-none', 'acc:journal/x');
  const customer = randomUUID();
  await asOwner(`INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency)
    VALUES ('${mine}', '${customer}', 'invoice', 'n3', 'Other Customer', '2025-01-01', 'NZD')`);
  await book('named-credit', 'acc:credit/x');
  await asOwner(`INSERT INTO credit_notes (tenant_id, id, document_id, posting_id, number, credit_date, reason)
    SELECT tenant_id, gen_random_uuid(), '${customer}', id, 'c1', '2025-01-01', 'returned' FROM postings WHERE entry_id = 'named-credit'`);
  await book('named-both', `acc:inv/${customer}/1`);
  await asOwner(`INSERT INTO credit_notes (tenant_id, id, document_id, posting_id, number, credit_date, reason)
    SELECT tenant_id, gen_random_uuid(), '${bill}', id, 'c2', '2025-01-01', 'returned' FROM postings WHERE entry_id = 'named-both'`);
  const asked = ['named-both', 'named-credit', coded.id, 'named-bill', 'named-sent', 'named-undone', 'named-none'];
  const found = async (tenant: string) => (await server.withTenant(tenant, (client) => client.query(partiesOfEntries, [tenant, asked]))).rows;
  const rows = await found(mine);
  assert.equal(rows.length, 6);
  assert.deepEqual(Object.fromEntries(rows.map(({ entryId, key, name }) => [entryId, [key, name]])), {
    'named-both': ['other customer', 'Other Customer'],
    'named-credit': ['other customer', 'Other Customer'],
    [coded.id]: ['named payee', 'Named Payee'],
    'named-bill': ['named supplier', 'Named   Supplier'],
    'named-sent': ['named customer', 'Named Customer'],
    'named-undone': ['named supplier', 'Named   Supplier'],
  });
  assert.deepEqual(await found(theirs), []);

  const lines = asTheLedger({ listAccountLines: async () => ({ lines: [], next_page_token: '', final: true }) }) as unknown as Reads;
  const totals = async () => {
    const report = await partyTotals(server, lines, mine, { range: null, now: new Date('2025-06-01T00:00:00Z') });
    return 'refused' in report ? report.refused[0]!.code : 'answered';
  };
  assert.equal(await totals(), 'answered');
  await inTenant(`INSERT INTO history_imports (tenant_id, id, kind, starts_on, ends_on, mapping, rows_read, rows_kept, imported_by)
    VALUES ('${mine}', gen_random_uuid(), 'tb', '2024-04-01', '2025-04-01', 'm', 1, 1, 'tester')`);
  assert.equal(await totals(), 'imported_year');
  await inTenant(`UPDATE history_imports SET withdrawn_at = now(), withdrawn_by = 'tester', withdrawn_reason = 'x'`);
  assert.equal(await totals(), 'answered');

  await asOwner(`INSERT INTO postings (tenant_id, id, kind, external_id, posting_date, state, entry_id)
    VALUES ('${mine}', gen_random_uuid(), 'opening', 'acc:opening/x', '2025-01-01', 'booked', 'cash-opening')`);
  await book('cash-opening-undone', 'acc:opening/x/void', 'cash-opening');
  const opened = await server.withTenant(mine, (client) =>
    client.query<{ id: string }>(openingEntries, [mine, ['cash-opening', 'cash-opening-undone', 'named-bill']]));
  assert.deepEqual(opened.rows.map(({ id }) => id).sort(), ['cash-opening', 'cash-opening-undone']);
  const takenBack = await server.withTenant(mine, (client) =>
    client.query<{ id: string }>(reversalEntries, [mine, ['cash-opening', 'cash-opening-undone', 'named-bill']]));
  assert.deepEqual(takenBack.rows.map(({ id }) => id), ['cash-opening-undone']);
  const balances = asTheLedger({
    getBalance: async () => ({ totals: [], final: true, locked_through: '' }),
    listAccountLines: async () => ({ lines: [], next_page_token: '', final: true }),
  }) as unknown as Reads;
  const cash = await cashMonths(server, balances, mine, { range: null, now: new Date('2025-06-01T00:00:00Z') });
  assert.ok(!('refused' in cash), JSON.stringify(cash));
  assert.ok(cash.accounts.length > 0);
});
