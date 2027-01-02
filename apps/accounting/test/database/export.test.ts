import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { Database } from '../../src/database/database.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';
import { chmod, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { run, type Host } from '../../src/commands.ts';
import { readCsv } from '../../src/csv.ts';
import { findContact } from '../../src/invoices/directory.ts';
import { expectedHere, exportedTables, leftOutTables, snapshot } from '../../src/reports/everything.ts';
import { openArchive } from '../../src/restore/archive.ts';
import { entries } from '../zip-entries.ts';

const name = `test_${randomUUID().replaceAll('-', '')}`;
const at = (user: string, database = name) => ({ connectionString: `postgres://${user}@postgres:5432/${database}` });
const [mine, theirs, moving] = [randomUUID(), randomUUID(), randomUUID()];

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

before(async () => {
  await connected('postgres', (client) => client.query(`CREATE DATABASE ${name} OWNER accounting_migrator`), 'postgres');
  await connected('accounting_migrator', async (client) => migrate(client, await loadMigrations()));
  server = new Database(new pg.Pool(at('accounting_server')));
  for (const [tenant, owner, count] of [[mine, 'Mine ', 450], [theirs, 'Theirs ', 3], [moving, 'Moving ', 201]] as const)
    await server.withTenant(tenant, async (client) => {
      await client.query("INSERT INTO books VALUES ($1, 'ledger', 'NZ', 'NZD', 'UTC')", [tenant]);
      await client.query(
        `INSERT INTO accounts (tenant_id, id, code, name, type)
         SELECT $1, gen_random_uuid(), n::text, $2 || n, 'asset' FROM generate_series(1, $3) AS n`,
        [tenant, owner, count],
      );
    });
});

after(async () => {
  await server.close();
  await connected('postgres', (client) => client.query(`DROP DATABASE ${name}`), 'postgres');
});

test('every table of a tenant is exported or left out by name', async () => {
  assert.deepEqual(leftOutTables, ['assistant_tokens', 'authenticators', 'link_codes', 'sessions']);
  await connected('postgres', async (client) => {
    const { rows } = await client.query(
      "SELECT table_name AS name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'tenant_id'",
    );
    assert.deepEqual(rows.map(({ name }) => name).sort(), [...exportedTables, ...leftOutTables].sort());
  });
});

test('an export holds every row of its own tenant, page by page, under the hashes of its manifest', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'export-'));
  const out = join(folder, 'books.zip');
  const said: string[] = [];
  const output = { say: (line: string) => said.push(line), warn: (line: string) => said.push(line) };
  const single = new Database(new pg.Pool({ ...at('accounting_server'), max: 1, connectionTimeoutMillis: 2000 }));
  const host = {
    open: async () => ({ database: { withTenant: single.withTenant.bind(single), read: single.read.bind(single), close: async () => {} } }),
    stopSignal: () => new AbortController().signal,
  } as unknown as Host;
  const kept = [Buffer.from('a,b\r\n1,2\r\n'), Buffer.from([0, 255, 10, 34])];
  await server.withTenant(mine, async (client) => {
    for (const [at, file] of kept.entries()) {
      const id = randomUUID();
      await client.query(
        `INSERT INTO history_imports (tenant_id, id, kind, starts_on, ends_on, mapping, rows_read, rows_kept, imported_by)
         VALUES ($1, $2, 'tb', $3, $3, '{}', 1, 1, 'Olive')`,
        [mine, id, `202${at}-03-31`],
      );
      await client.query('INSERT INTO history_files VALUES ($1, $2, $3, $4)', [mine, id, createHash('sha256').update(file).digest('hex'), file]);
    }
  });
  const command = ['books', 'export', '--tenant', mine, '--out', out, '--by', 'Olive'];
  await chmod(folder, 0o555);
  const root = process.getuid!() === 0;
  if (root) process.seteuid!(65534);
  try {
    assert.equal(await run(command, {}, output, host), 2, said.join('\n'));
    assert.match(said.at(-1)!, new RegExp(`chown ${process.geteuid!()} ${folder}`));
  } finally {
    if (root) process.seteuid!(0);
    await chmod(folder, 0o700);
  }
  assert.equal(await run(command, { ACCOUNTING_COMMIT: 'a1b2c3' }, output, host), 0, said.join('\n'));
  assert.equal(await run(command, {}, output, host), 2);
  assert.match(said.at(-1)!, /already exists/);
  await connected('postgres', async (client) => {
    const { rows } = await client.query("SELECT 1 FROM events WHERE tenant_id = $1 AND action = 'exported'", [mine]);
    assert.equal(rows.length, 1);
  });
  await single.close();
  const bytes = await readFile(out);
  const archive = await openArchive(out, await server.withTenant(mine, expectedHere));
  assert.ok('rows' in archive, JSON.stringify(archive));
  assert.equal(archive.commit, 'a1b2c3');
  const read = async (table: string) => {
    const rows: (string | null)[][] = [];
    for await (const batch of archive.rows(table)) rows.push(...batch);
    return rows;
  };
  assert.equal((await read('accounts')).length, 450);
  assert.deepEqual((await read('history_files')).map((row) => row[3]).sort(), kept.map((file) => `\\x${file.toString('hex')}`).sort());
  await archive.close();
  await rm(folder, { recursive: true });
  const found = entries(bytes);
  const manifest = JSON.parse(found.get('manifest.json')!.toString());
  assert.equal(manifest.format, 2);
  assert.match(manifest.migration, /^\d{4}_[a-z_]+\.sql$/);
  assert.equal(manifest.ledger.included, false);
  const listed = manifest.tables.flatMap(({ files }: { files: { name: string; sha256: string }[] }) => files);
  for (const file of listed)
    assert.equal(createHash('sha256').update(found.get(file.name)!).digest('hex'), file.sha256);
  const table = (wanted: string) => manifest.tables.find((one: { table: string }) => one.table === wanted);
  assert.deepEqual([table('accounts').rows, table('accounts').files.length, table('events').rows], [450, 3, 1]);
  const lines = table('accounts').files.flatMap((file: { name: string }) =>
    found.get(file.name)!.toString().trimEnd().split('\r\n').slice(1),
  );
  assert.deepEqual(table('accounts').columns.slice(0, 2), [{ name: 'tenant_id', type: 'uuid' }, { name: 'id', type: 'uuid' }]);
  assert.ok(!table('files').columns.some(({ name }: { name: string }) => name === 'content'));
  assert.equal(new Set(lines).size, 450);
  assert.ok(lines.some((line: string) => line.includes(`${mine},`) && line.includes(',7,Mine 7,asset')));
  const held = table('history_files').files.map((file: { name: string }) => found.get(file.name)!.toString().split('\r\n')[1]);
  assert.equal(held.length, 2);
  assert.deepEqual(held.map((line: string) => line.split(',')[3]).sort(), kept.map((file) => `\\x${file.toString('hex')}`).sort());
  const [events] = table('events').files;
  const noted = found.get(events.name)!.toString();
  assert.ok(noted.includes('exported') && noted.includes('Olive'));
  assert.ok(![...found.values()].some((data) => data.includes('Theirs')));
});

test('an export is of one moment: what is booked while it runs is not in it', async () => {
  const parts: Buffer[] = [];
  const late = "INSERT INTO accounts (tenant_id, id, code, name, type) VALUES ($1, 'ffffffff-ffff-ffff-ffff-ffffffffffff', 'late', 'Late', 'asset')";
  await snapshot(server, moving, new Date(), async (chunks) => {
    for await (const part of chunks) {
      if (!parts.length) await server.withTenant(moving, (client) => client.query(late, [moving]));
      parts.push(part);
    }
  });
  const found = entries(Buffer.concat(parts));
  const manifest = JSON.parse(found.get('manifest.json')!.toString());
  assert.equal(manifest.tables.find((one: { table: string }) => one.table === 'accounts').rows, 201);
  assert.ok(!found.get('plain/1-accounts.csv')!.toString().includes('late'));
});

test('an export whose connection is cut between two pages fails, and the process goes on', async () => {
  const cut = "SELECT pg_terminate_backend(pid, 5000) FROM pg_stat_activity WHERE datname = $1 AND state = 'idle in transaction'";
  const read = snapshot(server, moving, new Date(), async (chunks) => {
    await chunks.next();
    await connected('postgres', async (client) => assert.equal((await client.query(cut, [name])).rowCount, 1), 'postgres');
    await setTimeout(100);
    for await (const part of chunks) assert.ok(part);
  });
  await assert.rejects(read, /connection|terminating/i);
});

const invoiceKey = `acc:inv/${createHash('sha256').update('S-1').digest('hex').slice(0, 32)}/1`;

test('the readable files follow the books: names for ids, unpaid documents, the latest version of a bank line', async () => {
  const [tenant, account, document, removed, bank, upload, line, excluded, gone, held, taken] = Array.from({ length: 11 }, () =>
    randomUUID(),
  );
  await server.withTenant(tenant, async (client) => {
    const add = (text: string, ...values: unknown[]) => client.query(text, [tenant, ...values]);
    await add("INSERT INTO books VALUES ($1, 'ledger', 'NZ', 'NZD', 'UTC')");
    await add("INSERT INTO accounts (tenant_id, id, code, name, type) VALUES ($1, $2, '100', 'Cheque', 'asset')", account);
    await add("INSERT INTO contacts VALUES ($1, 'c1', 1, 'Example Customer', '', 'NZ', '{1 Example Street}', '')");
    for (const [id, number, removedAt] of [[document, 'INV-7', null], [removed, 'INV-8', '2027-03-13']]) {
      await add(
        `INSERT INTO documents (tenant_id, id, kind, number, party, document_date, due_date, currency, removed_at, source_id)
         VALUES ($1, $2, 'invoice', $3, 'Example Customer', '2027-03-12', '2027-04-20', 'NZD', $4, $5)`,
        id,
        number,
        removedAt,
        removedAt ? null : 'S-1',
      );
      await add(
        `INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross, description)
         VALUES ($1, $2, 1, $3, 1000, 150, 1150, 'Consulting')`,
        id,
        account,
      );
    }
    await add(
      `INSERT INTO bank_accounts (tenant_id, id, account_id, label, currency, first_date, mapping)
       VALUES ($1, $2, $3, 'Everyday', 'NZD', '2027-04-01', '{}')`,
      bank,
      account,
    );
    await add("INSERT INTO bank_uploads (tenant_id, id, bank_account_id, source) VALUES ($1, $2, $3, 'feed')", upload, bank);
    await add('INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id) VALUES ($1, $2, $3, $4)', line, bank, upload);
    for (const [number, description] of [[1, 'PENDING'], [2, 'Example payment']])
      await add(
        `INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency, description)
         VALUES ($1, $2, $3, $4, '2027-04-02', -500, 'NZD', $5)`,
        line,
        bank,
        number,
        description,
      );
    for (const [id, day, column, value] of [
      [excluded, 3, 'excluded_reason', 'Private'],
      [gone, 4, 'gone_at', '2027-04-05'],
      [held, 5, 'held', true],
      [taken, 6, 'removed_at', '2027-04-05'],
    ]) {
      await add(
        `INSERT INTO bank_lines (tenant_id, id, bank_account_id, upload_id, ${column}) VALUES ($1, $2, $3, $4, $5)`,
        id,
        bank,
        upload,
        value,
      );
      await add(
        `INSERT INTO bank_line_versions (tenant_id, line_id, bank_account_id, number, line_date, amount, currency, description)
         VALUES ($1, $2, $3, 1, $4, 100, 'NZD', $5)`,
        id,
        bank,
        `2027-04-0${day}`,
        column,
      );
    }
    const registration = randomUUID();
    await add("INSERT INTO tax_registrations (tenant_id, id, country) VALUES ($1, $2, 'NZ')", registration);
    await add(
      `INSERT INTO tax_returns (tenant_id, id, registration_id, period_start, period_end, state, boxes, filed_on)
       VALUES ($1, gen_random_uuid(), $2, '2027-02-01', '2027-03-31', 'external', NULL, NULL),
         ($1, gen_random_uuid(), $2, '2027-04-01', '2027-05-31', 'filed', '{"5": "1150", "15": "150"}', '2027-06-20')`,
      registration,
    );
    const change = randomUUID();
    await add(
      `INSERT INTO tax_returns (tenant_id, id, registration_id, period_start, period_end, state, version, boxes,
         requested_on, reference)
       VALUES ($1, $2, $3, '2027-04-01', '2027-05-31', 'requested', 2, '{"5": "0", "15": "0"}', '2027-07-01', 'R-2')`,
      change,
      registration,
    );
    await add("INSERT INTO return_decisions VALUES ($1, $2, 'accepted', '2027-07-02')", change);
    await add(
      `INSERT INTO postings (tenant_id, id, kind, external_id, posting_date)
       VALUES ($1, gen_random_uuid(), 'invoice', $2, '2027-03-12')`,
      invoiceKey,
    );
    const paid = randomUUID();
    await add(
      `INSERT INTO postings (tenant_id, id, kind, external_id, posting_date)
       VALUES ($1, $2, 'payment', 'acc:pay/example', '2027-03-13')`,
      paid,
    );
    await add("UPDATE postings SET state = 'booked', entry_id = 'e2' WHERE tenant_id = $1 AND id = $2", paid);
    await add(
      `INSERT INTO invoice_payments (tenant_id, gateway, payment_id, document_id, posting_id, paid_on, amount)
       VALUES ($1, 'example', 'p1', $2, $3, '2027-03-13', 1150)`,
      removed,
      paid,
    );
    const [matched, match] = [randomUUID(), randomUUID()];
    await add(
      `INSERT INTO postings (tenant_id, id, kind, external_id, posting_date)
       VALUES ($1, $2, 'bank', 'acc:bank/example', '2027-04-02')`,
      matched,
    );
    await add("UPDATE postings SET state = 'booked', entry_id = 'e3' WHERE tenant_id = $1 AND id = $2", matched);
    await add(
      `INSERT INTO bank_matches (tenant_id, id, line_id, line_version, posting_id)
       VALUES ($1, $2, $3, 2, $4)`,
      match,
      line,
      matched,
    );
    await add('INSERT INTO allocations VALUES ($1, $2, 1, $3, 500)', match, removed);
    await add('UPDATE accounts SET ledger_account_id = $2 WHERE tenant_id = $1', 'cheque');
  });
  const booked = (side: 'SIDE_DEBIT' | 'SIDE_CREDIT') => ({
    account_id: 'cheque',
    entry_id: 'e1',
    entry_external_id: invoiceKey,
    posting_date: '2027-03-12',
    side,
    amount: '1150',
    currency: 'NZD',
  });
  const parts: Buffer[] = [];
  const work = async (chunks: AsyncGenerator<Buffer>) => {
    for await (const part of chunks) parts.push(part);
  };
  const payment = { ...booked('SIDE_DEBIT'), entry_id: 'e2', entry_external_id: 'acc:pay/example', posting_date: '2027-03-13' };
  const coded = { ...booked('SIDE_DEBIT'), entry_id: 'e3', entry_external_id: 'acc:bank/example', posting_date: '2027-04-02' };
  const journal = { lines: [booked('SIDE_DEBIT'), payment, coded], unchanged: async () => true };
  await assert.rejects(snapshot(server, tenant, new Date(), work, { journal: { ...journal, unchanged: async () => false } }), /run it again/);
  await snapshot(server, tenant, new Date('2027-05-10'), work, { journal, commit: 'a1b2c3' });
  const found = entries(Buffer.concat(parts));
  const rows = (name: string) => found.get(`plain/${name}.csv`)!.toString().trimEnd().split('\r\n').slice(1);
  const listing = JSON.parse(found.get('manifest.json')!.toString());
  assert.equal(listing.commit, 'a1b2c3');
  const tables: { table: string; files: { empty?: Record<string, number[]> }[] }[] = listing.tables;
  assert.deepEqual(tables.find(({ table }) => table === 'contacts')!.files[0]!.empty?.['email'], [1]);
  assert.deepEqual(rows('1-accounts'), ['100,Cheque,asset,']);
  assert.deepEqual(rows('2-contacts'), ['Example Customer,,NZ,1 Example Street,']);
  assert.deepEqual(rows('3-unpaid-invoices-and-bills'), ['invoice,INV-7,Example Customer,2027-03-12,2027-04-20,NZD,11.50,0.00,11.50,0.00']);
  assert.deepEqual(rows('4-bank-transactions'), [
    '100,Everyday,2027-04-02,Example payment,NZD,-5.00,',
    '100,Everyday,2027-04-03,excluded_reason,NZD,1.00,Private',
    '100,Everyday,2027-04-04,gone_at,NZD,1.00,the bank feed no longer has it',
    '100,Everyday,2027-04-05,held,NZD,1.00,waiting for a decision: it may repeat another line',
  ]);
  assert.deepEqual(rows('5-gst-returns'), [
    '2027-02-01,2027-03-31,1,external,,,,,',
    '2027-04-01,2027-05-31,1,filed,2027-06-20,,,,',
    '2027-04-01,2027-05-31,2,accepted,,2027-07-01,2027-07-02,R-2,',
  ]);
  assert.ok(rows('6-gst-return-2027-05-31-version-2').some((row) => row.startsWith('state,,accepted,')));
  assert.ok(rows('6-gst-return-2027-05-31').some((row) => row.startsWith('box,15,1.50,')));
  assert.ok(!found.has('plain/6-gst-return-2027-03-31.csv'));
  const manifest = JSON.parse(found.get('manifest.json')!.toString());
  const { files } = manifest.tables.find(({ table }: { table: string }) => table === 'document_lines');
  assert.match(found.get(files[0].name)!.toString(), /,description\r\n[^\r]+,Consulting\r\n/);
  const header = (name: string) => found.get(`plain/${name}.csv`)!.toString().split('\r\n')[0];
  assert.equal(header('7-journal'), 'date,entry,account code,account name,description,contact,document,currency,debit,credit');
  assert.equal(header('8-trial-balances'), 'date,account code,account name,currency,debit,credit');
  assert.deepEqual(manifest.ledger, { included: true, postingsNotBooked: 1 });
  assert.deepEqual(rows('7-journal'), [
    '2027-03-12,e1,100,Cheque,invoice,Example Customer,invoice INV-7,NZD,11.50,',
    '2027-03-13,e2,100,Cheque,payment,Example Customer,invoice INV-8,NZD,11.50,',
    '2027-04-02,e3,100,Cheque,Example payment,Example Customer,invoice INV-8,NZD,11.50,',
  ]);
  assert.deepEqual(rows('8-trial-balances'), ['2027-05-10,100,Cheque,NZD,34.50,']);
  const listed: { name: string; sha256: string }[] = manifest.plain;
  assert.deepEqual(listed.map(({ name }) => name), [...found.keys()].filter((name) => name.startsWith('plain/')));
  for (const { name, sha256 } of listed) assert.equal(createHash('sha256').update(found.get(name)!).digest('hex'), sha256);
});

test('a book loaded from its export gives the same contact pages', async () => {
  const [tenant, account, sender] = [randomUUID(), randomUUID(), randomUUID()];
  const local = randomUUID();
  await server.withTenant(tenant, async (client) => {
    const add = (text: string, ...values: unknown[]) => client.query(text, [tenant, ...values]);
    await add("INSERT INTO books VALUES ($1, 'ledger', 'NZ', 'NZD', 'UTC')");
    await add("INSERT INTO accounts (tenant_id, id, code, name, type) VALUES ($1, $2, '200', 'Sales', 'income')", account);
    for (const [id, sourceId, name] of [[sender, 's-1', 'New Name'], [local, null, 'Local']])
      await add(
        `INSERT INTO contacts (tenant_id, id, source_id, changed_at, name, email, country, address_lines, tax_number)
         VALUES ($1, $2, $3, 1, $4, '', 'NZ', '{1 Example Street,""}', '')`,
        id,
        sourceId,
        name,
      );
    for (const [number, party, contact] of [['A-1', 'Old Name', sender], ['A-2', 'Local', local]]) {
      const id = randomUUID();
      await add(
        `INSERT INTO documents (tenant_id, id, kind, number, party, document_date, currency, contact_id)
         VALUES ($1, $2, 'invoice', $3, $4, '2027-04-01', 'NZD', $5)`,
        id,
        number,
        party,
        contact,
      );
      await add(
        'INSERT INTO document_lines (tenant_id, document_id, position, account_id, net, tax, gross) VALUES ($1, $2, 1, $3, 1000, 150, 1150)',
        id,
        account,
      );
    }
  });
  const parts: Buffer[] = [];
  await snapshot(server, tenant, new Date(), async (chunks) => {
    for await (const part of chunks) parts.push(part);
  });
  const found = entries(Buffer.concat(parts));
  const manifest = JSON.parse(found.get('manifest.json')!.toString());
  const restored = `${name}_restored`;
  await connected('postgres', (client) => client.query(`CREATE DATABASE ${restored} OWNER accounting_migrator`), 'postgres');
  await connected('accounting_migrator', (client) => migrate(client, loadMigrations()), restored);
  const loaded = new Database(new pg.Pool(at('accounting_server', restored)));
  try {
    for (const wanted of ['books', 'accounts', 'contacts', 'documents', 'document_lines']) {
      const table = manifest.tables.find((one: { table: string }) => one.table === wanted);
      const columns: string[] = table.columns.map((column: { name: string }) => column.name);
      for (const file of table.files) {
        const read = readCsv(found.get(file.name)!, { header: columns, maxBytes: 100_000, maxRows: 100 });
        assert.ok('rows' in read);
        for (const [index, { fields }] of read.rows.entries()) {
          const values = columns.map((column) =>
            fields[column] === '' && !file.empty?.[column]?.includes(index + 1) ? null : fields[column],
          );
          await loaded.withTenant(tenant, (client) =>
            client.query(`INSERT INTO ${wanted} (${columns.join()}) VALUES (${columns.map((_, at) => `$${at + 1}`).join()})`, values),
          );
        }
      }
    }
    for (const id of [sender, local]) {
      const page = await findContact(server, tenant, id);
      assert.equal(page!.sales.length, 1);
      assert.deepEqual(await findContact(loaded, tenant, id), page);
    }
  } finally {
    await loaded.close();
    await connected('postgres', (client) => client.query(`DROP DATABASE ${restored}`), 'postgres');
  }
});
