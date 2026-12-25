import assert from 'node:assert/strict';
import test from 'node:test';
import { expectedTables, judge, type Facts } from './check.ts';
import { loadMigrations, type Migration } from './migrations.ts';

const files: Migration[] = [{ name: '0001.sql', sql: '', sha256: 'a' }];

function good(): Facts {
  return {
    roles: [{ name: 'accounting_server', superuser: false, bypassrls: false, createrole: false, replication: false }],
    owned: [],
    creates: [],
    historyWritable: false,
    applied: [{ name: '0001.sql', sha256: 'a' }],
    tables: Object.entries(expectedTables).map(([name, { policies, triggers }]) => ({
      name,
      enabled: true,
      forced: true,
      rewritable: false,
      deletable: name === 'sessions',
      policies: [...policies],
      triggers: [...triggers],
    })),
  };
}

test('a database as migrated passes', () => {
  assert.deepEqual(judge(good(), files), []);
});

test('the migrations create what the check expects, each table behind forced row-level security', () => {
  const sql = loadMigrations().map((migration) => migration.sql).join('\n');
  const named = (pattern: RegExp) => [...sql.matchAll(pattern)].map(([, name]) => name).sort();
  const tables = Object.keys(expectedTables).sort();
  assert.deepEqual(named(/^CREATE TABLE (\w+)/gm), tables);
  assert.deepEqual(named(/^ALTER TABLE (\w+) ENABLE ROW LEVEL SECURITY;/gm), tables);
  const forcing = new Map([...sql.matchAll(/^ALTER TABLE (\w+) (FORCE|NO FORCE) ROW LEVEL SECURITY;/gm)].map(([, name, how]) => [name, how]));
  assert.deepEqual([...forcing].flatMap(([name, how]) => (how === 'FORCE' ? [name] : [])).sort(), tables);
  assert.deepEqual(named(/^CREATE POLICY tenant ON (\w+)/gm), tables);
  const looked = tables.filter((table) => expectedTables[table].policies.length > 1);
  assert.deepEqual(named(/^CREATE POLICY lookup ON (\w+) FOR SELECT$/gm), looked);
  for (const [table, { triggers }] of Object.entries(expectedTables)) {
    const created = new RegExp(`^CREATE TRIGGER (\\w+) [A-Z ]+ ON ${table} `, 'gm');
    assert.deepEqual(named(created), [...triggers].sort(), table);
  }
});

test('each way of being wrong is refused', () => {
  const cases: [RegExp, (facts: Facts) => void][] = [
    [/superuser/, (facts) => (facts.roles[0].superuser = true)],
    [/bypassrls/, (facts) => (facts.roles[0].bypassrls = true)],
    [/createrole/, (facts) => (facts.roles[0].createrole = true)],
    [/replication/, (facts) => (facts.roles[0].replication = true)],
    [/owns books/, (facts) => facts.owned.push('books')],
    [/create objects in the database/, (facts) => facts.creates.push('the database')],
    [/record of applied migrations/, (facts) => (facts.historyWritable = true)],
    [/not migrated/, (facts) => (facts.applied = [])],
    [/has changed/, (facts) => (facts.applied[0].sha256 = 'b')],
    [/migration this release does not/, (facts) => facts.applied.push({ name: '0002.sql', sha256: 'a' })],
    [/books is missing/, (facts) => (facts.tables = facts.tables.filter(({ name }) => name !== 'books'))],
    [/rewrite or empty table accounts/, (facts) => (facts.tables[0].deletable = true)],
    [/forced/, (facts) => (facts.tables[0].forced = false)],
    [/forced/, (facts) => (facts.tables[0].enabled = false)],
    [/policies/, (facts) => facts.tables[0].policies.push('another')],
    [/policies/, (facts) => (facts.tables[0].policies = [])],
    [/rewrite or empty/, (facts) => (facts.tables[0].rewritable = true)],
    [/extra is not one/, (facts) => facts.tables.push({ ...facts.tables[0], name: 'extra' })],
  ];
  for (const [message, spoil] of cases) {
    const facts = good();
    spoil(facts);
    assert.match(judge(facts, files).join('\n'), message);
  }
});

test('each table needs each of its triggers', () => {
  for (const [name, { triggers }] of Object.entries(expectedTables)) {
    for (const trigger of triggers) {
      const facts = good();
      const table = facts.tables.find((each) => each.name === name)!;
      table.triggers = table.triggers.filter((each) => each !== trigger);
      assert.deepEqual(judge(facts, files), [`table ${name} is missing the trigger ${trigger}`]);
    }
  }
});
