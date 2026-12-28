import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { memoryLedger } from '../memory-ledger.ts';
import { Database } from '../../src/database/database.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';
import { expectedHere, leftOutTables, snapshot } from '../../src/reports/everything.ts';
import { ledgerJournal, type Journal } from '../../src/reports/journal-walk.ts';
import { ledgerKey } from '../../src/books/setup.ts';
import { accountKey } from '../../src/outbox/store.ts';
import { bookAgain } from '../../src/restore/book.ts';
import { runRestore } from '../../src/restore/command.ts';
import { restoreBooks } from '../../src/restore/restore.ts';
import { openArchive, type Archive, type Value } from '../../src/restore/archive.ts';
import { loadBooks, loadOrder, type NewIds } from '../../src/restore/load.ts';

const [from, into] = [0, 1].map(() => `test_${randomUUID().replaceAll('-', '')}`) as [string, string];
const at = (user: string, database: string) => ({ connectionString: `postgres://${user}@postgres:5432/${database}` });
const [original, restored, beside, rehearsed] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
const [bank, sales, ann, bea, cal, posting, reversal, invoice, payment, credited, credit] = Array.from({ length: 11 }, () => randomUUID()) as string[];
const ledger: NewIds = {
  books: 'new-ledger',
  accounts: new Map([[bank!, 'new-bank']]),
  entries: new Map([[posting!, 'new-first'], [reversal!, 'new-reversal'], [payment!, 'new-paid'], [credited!, 'new-credited']]),
};
const content = Buffer.from([37, 80, 68, 70, 0, 255]);
let folder: string;
let source: Database;
let target: Database;

async function connected<T>(user: string, database: string, work: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client(at(user, database));
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

async function written(client: pg.ClientBase): Promise<void> {
  const add = (text: string, ...values: unknown[]) => client.query(text, [original, ...values]);
  await add("INSERT INTO books VALUES ($1, 'old-ledger', 'NZ', 'NZD', 'UTC')");
  await add("INSERT INTO accounts (tenant_id, id, code, name, type, ledger_account_id) VALUES ($1, $2, '100', 'Bank', 'asset', 'old-bank')", bank);
  await add("INSERT INTO accounts (tenant_id, id, code, name, type) VALUES ($1, $2, '200', '=Sales', 'income')", sales);
  for (const [user, name] of [[ann, 'Ann'], [bea, 'Bea']]) await add('INSERT INTO users (tenant_id, id, name) VALUES ($1, $2, $3)', user, name);
  await add("INSERT INTO users (tenant_id, id, name, disabled_at) VALUES ($1, $2, 'Cal', now())", cal);
  await add(
    `INSERT INTO identities (tenant_id, id, user_id, provider, issuer, subject)
     VALUES ($1, gen_random_uuid(), $2, 'example', 'https://issuer.example', 'ann')`,
    ann,
  );
  for (const { id, kind, key, reverses } of [
    { id: posting!, kind: 'invoice', key: 'first', reverses: null },
    { id: reversal!, kind: 'reversal', key: 'reversal', reverses: posting! },
    { id: payment!, kind: 'payment', key: 'paid', reverses: null },
    { id: credited!, kind: 'credit', key: 'credited', reverses: null },
  ]) {
    await add(
      `INSERT INTO postings (tenant_id, id, kind, external_id, posting_date, reverses_posting_id, after_posting_id)
       VALUES ($1, $2, $3, $4, '2027-04-01', $5, $5)`,
      id,
      kind,
      `acc:${key}`,
      reverses,
    );
    for (const [position, account, side] of [[1, bank, reverses ? 'credit' : 'debit'], [2, sales, reverses ? 'debit' : 'credit']]) {
      await add("INSERT INTO posting_lines VALUES ($1, $2, $3, $4, $5, 1150, 'NZD')", id, position, account, side);
    }
    await add("UPDATE postings SET state = 'booked', entry_id = $3 WHERE tenant_id = $1 AND id = $2", id, `old-${key}`);
  }
  await add(
    `INSERT INTO documents (tenant_id, id, kind, number, party, document_date, due_date, currency)
     VALUES ($1, $2, 'invoice', 'INV-1', 'Example Customer', '2027-04-01', '2027-04-20', 'NZD')`,
    invoice,
  );
  await add(
    `INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross, description)
     VALUES ($1, $2, 1, $3, 1000, 150, 1150, '')`,
    invoice,
    sales,
  );
  await add("INSERT INTO invoice_payments VALUES ($1, 'example', 'p-1', $2, $3, '2027-04-03', 1150)", invoice, payment);
  const voided = randomUUID();
  await add(
    `INSERT INTO documents (tenant_id, id, kind, number, party, document_date, due_date, currency, removed_at)
     VALUES ($1, $2, 'bill', 'B-1', 'Example Supplier', '2027-04-02', '2027-04-21', 'NZD', now())`,
    voided,
  );
  await add("INSERT INTO document_voids VALUES ($1, $2, 'entered twice', now())", voided);
  await add("INSERT INTO credit_notes VALUES ($1, $2, $3, $4, 'CN-1', '2027-04-04', 'Returned')", credit, invoice, credited);
  await add('INSERT INTO credit_lines VALUES ($1, $2, $3, 1, 100, 15, 115)', credit, invoice);
  await add(
    'INSERT INTO files (tenant_id, id, sha256, media_type, size, name, content, added_at) VALUES ($1, $2, $3, $4, $5, $6, $7, now())',
    randomUUID(),
    createHash('sha256').update(content).digest(),
    'application/pdf',
    content.length,
    'receipt.pdf',
    content,
  );
  const repeat = randomUUID();
  await add(
    `INSERT INTO bill_repeats (tenant_id, id, supplier, currency, lines, day, every_months, first_date, next_from, created_at)
     VALUES ($1, $2, 'Example Supplier', 'NZD', '[{}]', 31, 1, '2027-04-30', '2027-04-30', now())`,
    repeat,
  );
  await add(
    `INSERT INTO bill_drafts (tenant_id, id, lines, created_at, repeat_id, repeat_month)
     VALUES ($1, gen_random_uuid(), '[{}]', now(), $2, '2027-04-01')`,
    repeat,
  );
  for (const action of ['user_added', 'exported', 'exported', 'exported', 'exported', 'exported']) {
    await add("INSERT INTO events (tenant_id, id, at, operator, action) VALUES ($1, gen_random_uuid(), now(), 'Olive', $2)", action);
  }
}

async function exportedTo(database: Database, tenant: string, journal?: Journal, commit?: string): Promise<string> {
  const parts: Buffer[] = [];
  await snapshot(database, tenant, new Date(), async (chunks) => {
    for await (const part of chunks) parts.push(part);
  }, { journal, commit });
  const path = join(folder, `${randomUUID()}.zip`);
  await writeFile(path, Buffer.concat(parts));
  return path;
}

async function exported(database: Database, tenant: string, journal?: Journal): Promise<Archive> {
  const path = await exportedTo(database, tenant, journal);
  const opened = await openArchive(path, await database.withTenant(tenant, expectedHere));
  assert.ok('rows' in opened, JSON.stringify(opened));
  return opened;
}

async function rowsOf(archive: Archive, table: string): Promise<Value[][]> {
  const found: Value[][] = [];
  for await (const batch of archive.rows(table)) found.push(...batch);
  return found;
}

const restore = (archive: Archive, tenant: string, ids: NewIds | 'rehearse') =>
  connected('accounting_migrator', into, (client) =>
    loadBooks(client, archive, { tenant, operator: 'Olive', at: new Date(), ledger: ids }),
  );

before(async () => {
  folder = await mkdtemp(join(tmpdir(), 'restore-'));
  await Promise.all(
    [from, into].map(async (name) => {
      await connected('postgres', 'postgres', (client) => client.query(`CREATE DATABASE ${name} OWNER accounting_migrator`));
      await connected('accounting_migrator', name, async (client) => migrate(client, await loadMigrations()));
    }),
  );
  [source, target] = [from, into].map((name) => new Database(new pg.Pool(at('accounting_server', name)))) as [Database, Database];
  await source.withTenant(original, written);
});

after(async () => {
  await Promise.all([source.close(), target.close()]);
  for (const name of [from, into]) await connected('postgres', 'postgres', (client) => client.query(`DROP DATABASE ${name}`));
  await rm(folder, { recursive: true });
});

test('the order of a restore puts a table after those it points at, and knows each rule that acts on a load', async () => {
  await connected('postgres', into, async (client) => {
    const keys = await client.query<{ table: string; points: string }>(
      "SELECT conrelid::regclass::text AS table, confrelid::regclass::text AS points FROM pg_constraint WHERE contype = 'f' AND conrelid <> confrelid",
    );
    for (const { table, points } of keys.rows) {
      if (!leftOutTables.includes(table)) assert.ok(loadOrder.includes(points) && loadOrder.indexOf(points) < loadOrder.indexOf(table), `${table} before ${points}`);
    }
    const onInsert = await client.query<{ table: string }>(
      `SELECT tgrelid::regclass::text AS table FROM pg_trigger
       WHERE NOT tgisinternal AND tgtype & 4 = 4 AND tgtype & 2 = 2 ORDER BY 1`,
    );
    assert.deepEqual(onInsert.rows.map(({ table }) => table), ['posting_lines', 'tax_dues']);
    const unique = await client.query<{ name: string }>(
      `SELECT i.indexrelid::regclass::text AS name FROM pg_index i
       JOIN pg_class c ON c.oid = i.indrelid AND c.relnamespace = 'public'::regnamespace AND c.relname = ANY ($1)
       JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = i.indkey[0]
       WHERE i.indisunique AND a.attname <> 'tenant_id'`,
      [loadOrder],
    );
    assert.deepEqual(unique.rows.map(({ name }) => name), ['identities_one_tenant']);
  });
});

test('a rehearsal checks the whole load and leaves nothing behind', async () => {
  const archive = await exported(source, original);
  const done = await restore(archive, rehearsed, 'rehearse');
  assert.ok('withoutSignIn' in done, JSON.stringify(done));
  const held = await connected('postgres', into, (client) => client.query('SELECT FROM books'));
  assert.equal(held.rowCount, 0);
  await archive.close();
});

test('restored books hold what the export holds, under the new tenant and ledger ids', async () => {
  const archive = await exported(source, original);
  await connected('postgres', into, (client) => client.query("SELECT setval(pg_get_serial_sequence('events', 'seq'), 6, false)"));
  assert.equal((await rowsOf(archive, 'document_voids')).length, 1);
  const done = await restore(archive, restored, ledger);
  assert.deepEqual(done, { withoutSignIn: [{ id: bea, name: 'Bea', addAgain: true }], someoneCanSignIn: true });
  const again = await exported(target, restored);
  const newIds: Record<string, string> = {
    [original]: restored,
    'old-ledger': 'new-ledger',
    'old-bank': 'new-bank',
    'old-first': 'new-first',
    'old-reversal': 'new-reversal',
    'old-paid': 'new-paid',
    'old-credited': 'new-credited',
  };
  for (const table of loadOrder) {
    const expected = (await rowsOf(archive, table)).map((row) => row.map((value) => (value === null ? null : (newIds[value] ?? value))));
    const found = (await rowsOf(again, table)).filter((row) => table !== 'events' || !row.includes('restored'));
    assert.deepEqual(found, expected, table);
  }
  assert.deepEqual(await again.file(createHash('sha256').update(content).digest('hex'), 'application/pdf'), content);
  await target.withTenant(restored, async (client) => {
    const { rows } = await client.query('SELECT action, without_sign_in FROM events WHERE tenant_id = $1 ORDER BY seq DESC LIMIT 1', [restored]);
    assert.deepEqual(rows, [{ action: 'restored', without_sign_in: 1 }]);
  });
  const numbers = await connected('postgres', into, (client) =>
    client.query('SELECT count(*) - count(DISTINCT seq) AS repeated FROM events WHERE tenant_id = $1', [restored]),
  );
  assert.deepEqual(numbers.rows, [{ repeated: '0' }]);
  const twice = await restore(archive, restored, ledger);
  assert.ok('refused' in twice && twice.refused[0]!.code === 'tenant_in_use');
  const lone = randomUUID();
  await target.withTenant(lone, (client) =>
    client.query("INSERT INTO contacts (tenant_id, changed_at, name, email, country, address_lines, tax_number) VALUES ($1, 1, 'Dee', '', '', '{}', '')", [lone]),
  );
  const beside = await restore(archive, lone, ledger);
  assert.ok('refused' in beside && beside.refused[0]!.code === 'tenant_in_use', JSON.stringify(beside));
  await Promise.all([archive.close(), again.close()]);
});

test('a sign-in already linked on this server is restored unlinked, and the other books keep theirs', async () => {
  const archive = await exported(source, original);
  await restore(archive, randomUUID(), ledger);
  const done = await restore(archive, beside, ledger);
  assert.ok('withoutSignIn' in done, JSON.stringify(done));
  assert.deepEqual(
    [done.withoutSignIn.map(({ name, addAgain }) => [name, addAgain]), done.someoneCanSignIn],
    [[['Ann', undefined], ['Bea', true]], false],
  );
  const linked = await connected('postgres', into, (client) => client.query('SELECT tenant_id FROM identities WHERE unlinked_at IS NULL'));
  assert.equal(linked.rowCount, 1);
  assert.notEqual(linked.rows[0].tenant_id, beside);
  await archive.close();
});

async function nothingLeftIn(tenant: string): Promise<void> {
  await connected('postgres', into, async (client) => {
    const books = await client.query('SELECT FROM books WHERE tenant_id = $1', [tenant]);
    const armed = await client.query("SELECT FROM pg_trigger WHERE tgname = 'together' AND tgenabled = 'O'");
    assert.deepEqual([books.rowCount, armed.rowCount], [0, 2]);
  });
}

test('lines that do not balance are refused, and nothing is kept', async () => {
  const [lopsided, account, line, tenant] = Array.from({ length: 4 }, () => randomUUID()) as string[];
  await source.withTenant(lopsided!, async (client) => {
    const add = (text: string, ...values: unknown[]) => client.query(text, [lopsided, ...values]);
    await add("INSERT INTO books VALUES ($1, 'ledger', 'NZ', 'NZD', 'UTC')");
    await add("INSERT INTO accounts (tenant_id, id, code, name, type) VALUES ($1, $2, '100', 'Bank', 'asset')", account);
    await add(
      "INSERT INTO postings (tenant_id, id, kind, external_id, posting_date) VALUES ($1, $2, 'opening', 'acc:opening', '2027-04-01')",
      line,
    );
    await add("INSERT INTO posting_lines VALUES ($1, $2, 1, $3, 'debit', 5, 'NZD')", line, account);
  });
  const archive = await exported(source, lopsided!);
  for (const books of ['rehearse' as const, { ...ledger, accounts: new Map(), entries: new Map() }]) {
    const done = await restore(archive, tenant!, books);
    assert.ok('refused' in done && done.refused[0]!.code === 'unbalanced', JSON.stringify(done));
    await nothingLeftIn(tenant!);
  }
  await archive.close();
});

test('a load that fails or is killed while the rules are off keeps nothing and leaves them on', async () => {
  const archive = await exported(source, original);
  const gap = restore(archive, randomUUID(), { ...ledger, entries: new Map() });
  await assert.rejects(gap, /no new id for the posting/);
  for (const [end, expected] of [['fails', /the disk is gone/], ['is killed', /terminat|not queryable/]] as const) {
    const tenant = randomUUID();
    await connected('accounting_migrator', into, async (client) => {
      client.on('error', () => {});
      const rows: Archive['rows'] = async function* (table) {
        if (table === 'tax_dues') {
          const off = await client.query<{ pid: number }>("SELECT pg_backend_pid() AS pid FROM pg_trigger WHERE tgname = 'together' AND tgenabled = 'D'");
          assert.equal(off.rowCount, 2);
          if (end === 'fails') throw new Error('the disk is gone');
          await connected('postgres', into, (other) => other.query('SELECT pg_terminate_backend($1, 5000)', [off.rows[0]!.pid]));
        }
        yield* archive.rows(table);
      };
      await assert.rejects(loadBooks(client, { ...archive, rows }, { tenant, operator: 'Olive', at: new Date(), ledger }), expected, end);
    });
    await nothingLeftIn(tenant);
  }
  await archive.close();
});

async function restoredBy(archive: Archive, tenant: string, calls: ReturnType<typeof memoryLedger> | undefined) {
  const said: string[] = [];
  const output = { say: (line: string) => said.push(line), warn: (line: string) => said.push(line) };
  const code = await connected('accounting_migrator', into, (client) =>
    restoreBooks({ client, archive, ledger: calls, tenant, operator: 'Olive', at: new Date() }, output),
  );
  return { code, said: said.join('\n') };
}

test('a restore books the entries again and finds the trial balances of the export, or names what differs', async () => {
  const [tenant, cash, income, sale, undo, kept, waiting, clash] = Array.from({ length: 8 }, () => randomUUID()) as string[];
  const old = memoryLedger('old');
  const oldBooks = await old.createLedger(tenant!, 'acc:books');
  const held = await Promise.all([cash, income].map((id) => old.createAccount(tenant!, oldBooks, `acc:acct/${id}`, 'BALANCE_RULE_NONE')));
  await source.withTenant(tenant!, async (client) => {
    const add = (text: string, ...values: unknown[]) => client.query(text, [tenant, ...values]);
    await add("INSERT INTO books VALUES ($1, $2, 'NZ', 'NZD', 'UTC')", oldBooks);
    for (const [at, id] of [cash, income].entries()) {
      await add(
        "INSERT INTO accounts (tenant_id, id, code, name, type, ledger_account_id) VALUES ($1, $2, $3, 'A', 'asset', $4)",
        id,
        String(at),
        held[at],
      );
    }
    for (const [id, reverses] of [[sale, null], [undo, sale], [kept, null], [waiting, null]]) {
      await add(
        `INSERT INTO postings (tenant_id, id, kind, external_id, posting_date, reverses_posting_id)
         VALUES ($1, $2, $3, $4, '2026-04-01', $5)`,
        id,
        reverses ? 'reversal' : 'opening',
        `acc:${id}`,
        reverses,
      );
      await add("INSERT INTO posting_lines VALUES ($1, $2, 1, $3, $4, 700, 'NZD')", id, cash, reverses ? 'credit' : 'debit');
      await add("INSERT INTO posting_lines VALUES ($1, $2, 2, $3, $4, 700, 'NZD')", id, income, reverses ? 'debit' : 'credit');
    }
  });
  const chart = [cash, income].map((id) => ({ account: id!, side: 'debit' as const, amount: '700', currency: 'NZD' }));
  const lines = (back: boolean) => chart.map((line, at) => ({ ...line, side: (at === 0) === back ? ('credit' as const) : ('debit' as const) }));
  const booked = await bookAgain(old, tenant!, {
    books: { timeZone: 'UTC' },
    accounts: [cash!, income!],
    chart: [],
    history: [],
    entries: [
      { id: sale!, key: `acc:${sale}`, date: '2026-04-01', reverses: null, lines: lines(false) },
      { id: undo!, key: `acc:${undo}`, date: '2026-04-01', reverses: sale!, lines: lines(true) },
      { id: kept!, key: `acc:${kept}`, date: '2026-04-01', reverses: null, lines: lines(false) },
    ],
    conflicted: [],
    waiting: [],
  });
  await source.withTenant(tenant!, async (client) => {
    for (const [id, entry] of booked.entries) {
      await client.query("UPDATE postings SET state = 'booked', entry_id = $3 WHERE tenant_id = $1 AND id = $2", [tenant, id, entry]);
    }
  });
  const clean = await exported(source, tenant!, await ledgerJournal(source, old, tenant!));
  assert.match(String(await clean.plain('plain/8-trial-balances.csv')), /,0,A,NZD,7\.00,/);
  const fresh = randomUUID();
  const calls = memoryLedger();
  const dry = await restoredBy(clean, fresh, undefined);
  assert.deepEqual([dry.code, dry.said.includes('3 entries would be booked')], [0, true], dry.said);
  await nothingLeftIn(fresh);
  const done = await restoredBy(clean, fresh, calls);
  assert.equal(done.code, 0, done.said);
  assert.match(done.said, /1 posting was still pending: outbox deliver books it/);
  assert.match(done.said, /the trial balances are those of the export/);

  const late = randomUUID();
  const ahead = memoryLedger();
  const aheadBooks = await ahead.createLedger(late, ledgerKey);
  const there = await Promise.all(
    [cash, income].map((id) => ahead.createAccount(late, aheadBooks, accountKey(id!), 'BALANCE_RULE_NONE')),
  );
  await ahead.appendEntry(late, aheadBooks, {
    external_id: `acc:${waiting}`,
    posting_date: '2026-04-01',
    lines: old.entriesOf(oldBooks)[0]!.lines.map((line) => ({ ...line, account_id: there[held.indexOf(line.account_id)]! })),
  });
  const already = await restoredBy(clean, late, ahead);
  assert.equal(already.code, 0, already.said);
  assert.match(already.said, /already holds 1 of the pending postings/);
  assert.equal(ahead.entriesOf(aheadBooks).length, 4);

  const other = { external_id: `acc:${clash}`, posting_date: '2026-04-02', lines: old.entriesOf(oldBooks)[0]!.lines };
  const otherId = await old.appendEntry(tenant!, oldBooks, other);
  await source.withTenant(tenant!, async (client) => {
    await client.query("INSERT INTO postings (tenant_id, id, kind, external_id, posting_date) VALUES ($1, $2, 'opening', $3, '2026-04-02')", [
      tenant,
      clash,
      `acc:${clash}`,
    ]);
    await client.query("UPDATE postings SET state = 'conflicted', entry_id = $3 WHERE tenant_id = $1 AND id = $2", [tenant, clash, otherId]);
  });
  const conflicted = await exported(source, tenant!, await ledgerJournal(source, old, tenant!));
  const differs = await restoredBy(conflicted, randomUUID(), memoryLedger());
  assert.equal(differs.code, 1, differs.said);
  assert.match(differs.said, /was conflicted/);
  const kepts = await connected('postgres', into, (client) =>
    client.query("SELECT entry_id FROM postings WHERE state = 'conflicted' AND external_id = $1", [`acc:${clash}`]),
  );
  assert.deepEqual(kepts.rows, [{ entry_id: null }]);
  assert.match(differs.said, /trial balance differs at .*account 0, NZD: debit 14.00 in the export, debit 7.00 in the ledger now/);
  const without = await exported(source, tenant!);
  const unchecked = await restoredBy(without, randomUUID(), memoryLedger());
  assert.equal(unchecked.code, 0, unchecked.said);
  assert.match(unchecked.said, /the trial balances are not compared/);
  await Promise.all([clean.close(), conflicted.close(), without.close()]);
});

async function command(tenant: string, from: string) {
  const said: string[] = [];
  const env = { ACCOUNTING_MIGRATOR_DATABASE: at('accounting_migrator', into).connectionString, ACCOUNTING_INSECURE_DATABASE_CONNECTION: '1', ACCOUNTING_COMMIT: 'd4e5f6' };
  const output = { say: (line: string) => said.push(line), warn: (line: string) => said.push(line) };
  const code = await runRestore({ tenant, from, 'dry-run': 'true' }, env, output);
  return { code, said: said.join('\n') };
}

test('the command refuses a database behind the release and a file that is no archive', async () => {
  const path = await exportedTo(source, original, undefined, 'a1b2c3');
  const tenant = randomUUID();
  const sound = await command(tenant, path);
  assert.equal(sound.code, 0, sound.said);
  assert.match(sound.said, /written by commit a1b2c3, and this is commit d4e5f6/);
  assert.match(sound.said, /nothing was changed/);
  const text = join(folder, 'not-an-archive.txt');
  await writeFile(text, 'not a zip');
  assert.match((await command(tenant, text)).said, /this is not a books archive/);
  const name = loadMigrations().at(-1)!.name;
  const forget = (text: string) => connected('accounting_migrator', into, (client) => client.query(text, [name]));
  const { rows } = await forget('DELETE FROM public.schema_migrations WHERE name = $1 RETURNING *');
  try {
    assert.match((await command(tenant, path)).said, /run migrate first/);
  } finally {
    const columns = Object.keys(rows[0]!);
    await connected('accounting_migrator', into, (client) =>
      client.query(
        `INSERT INTO public.schema_migrations (${columns.join(', ')}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')})`,
        Object.values(rows[0]!),
      ),
    );
  }
});
