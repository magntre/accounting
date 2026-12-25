import type { PoolClient } from 'pg';
import { pendingMigrations, type Applied, type Migration } from './migrations.ts';

export type Role = { name: string; superuser: boolean; bypassrls: boolean; createrole: boolean; replication: boolean };
export type Table = { name: string; enabled: boolean; forced: boolean; rewritable: boolean; deletable: boolean; policies: string[]; triggers: string[] };
export type Expected = Record<string, { policies: string[]; triggers: string[]; deletes?: true }>;
export type Facts = { roles: Role[]; owned: string[]; creates: string[]; historyWritable: boolean; applied: Applied[]; tables: Table[] };

const tenantOnly = '(tenant_id = ( SELECT current_tenant_id() AS current_tenant_id))';
const tenantPolicy = `tenant PERMISSIVE ALL {public} ${tenantOnly} ${tenantOnly}`;

const unsetSeesNothing =
  "(tenant_id = ( SELECT (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid AS \"nullif\"))";

const wanted = "NULLIF(current_setting('app.lookup'::text, true), ''::text)";
const wantedHash = `( SELECT decode(${wanted}, 'hex'::text) AS decode)`;

function looked(rows: string): string[] {
  return [
    `lookup PERMISSIVE SELECT {public} (${rows})`,
    `tenant PERMISSIVE ALL {public} ${unsetSeesNothing} ${unsetSeesNothing}`,
  ];
}

export const expectedTables: Expected = {
  accounts: { policies: [tenantPolicy], triggers: ['keep'] },
  bank_accounts: { policies: [tenantPolicy], triggers: ['empty', 'keep', 'remove'] },
  bank_feeds: { policies: [tenantPolicy], triggers: ['empty', 'remove'] },
  bank_line_ids: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  bank_line_versions: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  bank_lines: { policies: [tenantPolicy], triggers: ['coded', 'empty', 'keep', 'remove'] },
  bank_matches: { policies: [tenantPolicy], triggers: ['empty', 'keep', 'release'] },
  bank_uploads: { policies: [tenantPolicy], triggers: ['empty', 'keep', 'remove'] },
  books: { policies: [tenantPolicy], triggers: [] },
  document_lines: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  documents: { policies: [tenantPolicy], triggers: ['empty', 'keep', 'remove'] },
  events: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  identities: { policies: looked(`(unlinked_at IS NULL) AND (((issuer || ' '::text) || subject) = ( SELECT ${wanted} AS "nullif"))`), triggers: [] },
  link_codes: { policies: looked(`(used_at IS NULL) AND (code_sha256 = ${wantedHash})`), triggers: [] },
  posting_lines: { policies: [tenantPolicy], triggers: ['empty', 'keep', 'together'] },
  postings: { policies: [tenantPolicy], triggers: ['empty', 'keep', 'release', 'settle'] },
  sessions: { policies: looked(`token_sha256 = ${wantedHash}`), triggers: [], deletes: true },
  tax_dues: { policies: [tenantPolicy], triggers: ['empty', 'keep', 'together'] },
  tax_registrations: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  tax_rows: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  tax_settings: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  users: { policies: [tenantPolicy], triggers: [] },
};

export function judge(facts: Facts, files: Migration[]): string[] {
  const problems: string[] = [];
  for (const role of facts.roles) {
    for (const power of ['superuser', 'bypassrls', 'createrole', 'replication'] as const) {
      if (role[power]) problems.push(`the role has ${power} through ${role.name}`);
    }
  }
  for (const owned of facts.owned) problems.push(`the role owns ${owned}`);
  for (const where of facts.creates) problems.push(`the role may create objects in ${where}`);
  if (facts.historyWritable) problems.push('the role may rewrite the record of applied migrations');
  try {
    for (const { name } of pendingMigrations(files, facts.applied)) problems.push(`not migrated: ${name}`);
  } catch (error) {
    problems.push((error as Error).message);
  }
  for (const name of Object.keys(expectedTables)) {
    if (!facts.tables.some((table) => table.name === name)) problems.push(`table ${name} is missing`);
  }
  for (const table of facts.tables) {
    if (!table.enabled || !table.forced) problems.push(`table ${table.name} has no forced row-level security`);
    if (table.rewritable) problems.push(`the role may rewrite or empty table ${table.name}`);
    const expected = expectedTables[table.name];
    if (!expected) {
      problems.push(`table ${table.name} is not one this release knows`);
      continue;
    }
    if (table.deletable && !expected.deletes) problems.push(`the role may rewrite or empty table ${table.name}`);
    if (table.policies.join('\n') !== expected.policies.join('\n')) {
      problems.push(`table ${table.name} does not have exactly its policies`);
    }
    for (const trigger of expected.triggers) {
      if (!table.triggers.includes(trigger)) problems.push(`table ${table.name} is missing the trigger ${trigger}`);
    }
  }
  return problems;
}

const member = "pg_has_role(current_user, oid, 'MEMBER')";

export async function readFacts(client: PoolClient): Promise<Facts> {
  const roles = await client.query<Role>(
    `SELECT rolname AS name, rolsuper AS superuser, rolbypassrls AS bypassrls, rolcreaterole AS createrole,
       rolreplication AS replication FROM pg_roles WHERE ${member}`,
  );
  const owned = await client.query<{ name: string }>(
    `WITH mine AS (SELECT oid FROM pg_roles WHERE ${member})
     SELECT relname::text AS name FROM pg_class WHERE relowner IN (SELECT oid FROM mine)
     UNION ALL SELECT proname::text FROM pg_proc WHERE proowner IN (SELECT oid FROM mine)
     UNION ALL SELECT nspname::text FROM pg_namespace WHERE nspowner IN (SELECT oid FROM mine)
     UNION ALL SELECT datname::text FROM pg_database
       WHERE datname = current_database() AND datdba IN (SELECT oid FROM mine)`,
  );
  const creates = await client.query<{ name: string }>(
    `SELECT 'the database' AS name WHERE has_database_privilege(current_database(), 'CREATE')
     UNION ALL SELECT 'schema ' || nspname FROM pg_namespace WHERE has_schema_privilege(oid, 'CREATE')
       AND nspname NOT LIKE 'pg\\_%'`,
  );
  const migrated = await client.query<{ found: boolean }>(
    "SELECT to_regclass('public.schema_migrations') IS NOT NULL AS found",
  );
  const applied = migrated.rows[0].found
    ? (await client.query<Applied>('SELECT name, sha256 FROM public.schema_migrations')).rows
    : [];
  const history = migrated.rows[0].found
    ? await client.query<{ writable: boolean }>(
        "SELECT has_table_privilege('public.schema_migrations', 'INSERT, UPDATE, DELETE, TRUNCATE') AS writable",
      )
    : undefined;
  const tables = await client.query<Table>(
    `SELECT c.relname AS name, c.relrowsecurity AS enabled, c.relforcerowsecurity AS forced,
       has_table_privilege(c.oid, 'UPDATE, TRUNCATE') AS rewritable,
       has_table_privilege(c.oid, 'DELETE') AS deletable,
       ARRAY(SELECT t.tgname::text FROM pg_trigger t
         WHERE t.tgrelid = c.oid AND NOT t.tgisinternal AND t.tgenabled IN ('O', 'A') ORDER BY 1) AS triggers,
       ARRAY(SELECT concat_ws(' ', p.policyname, p.permissive, p.cmd, p.roles::text, p.qual, p.with_check)
         FROM pg_policies p WHERE p.schemaname = n.nspname AND p.tablename = c.relname ORDER BY 1) AS policies
     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND c.relname <> 'schema_migrations'
     ORDER BY 1`,
  );
  return {
    roles: roles.rows,
    owned: owned.rows.map(({ name }) => name),
    creates: creates.rows.map(({ name }) => name),
    historyWritable: history?.rows[0].writable ?? false,
    applied,
    tables: tables.rows,
  };
}
