import assert from 'node:assert/strict';
import { test } from 'node:test';
import { accountRoles } from '../../../../libs/api/src/account-roles.ts';
import { reportLines } from '../countries/nz/report-lines.ts';
import { starterCharts } from '../countries/nz/starter-chart.ts';
import type { Database } from '../database/database.ts';
import { judgeChart } from './import-accounts.ts';
import { addStarterChart, isStarterKind } from './starter-chart.ts';

const lines = new Map(reportLines.lines.map(({ key, type }) => [key, type]));

test('every ready-made chart holds only codes, names, types, roles and report lines that stand', () => {
  for (const [kind, chart] of Object.entries(starterCharts)) {
    const rows = chart.map(({ code, name, type }, index) => ({ row: index + 2, fields: { code, name, type } }));
    assert.deepEqual(judgeChart(rows), [], kind);
    assert.equal(new Set(chart.map(({ name }) => name)).size, chart.length, kind);
    assert.equal(chart.some(({ name }) => name === 'Dividends paid'), kind === 'company', kind);
    for (const { code, type, role, reportLine } of chart) {
      if (role) assert.ok((accountRoles[role].types as readonly string[]).includes(type), `${kind} ${code} role`);
      if (reportLine) assert.equal(lines.get(reportLine), type, `${kind} ${code} line`);
      else assert.ok(role && reportLines.roleDefaults[role]?.[type], `${kind} ${code} has no line`);
    }
    const roles: string[] = chart.flatMap(({ role }) => role ?? []);
    assert.equal(new Set(roles).size, roles.length, kind);
    assert.deepEqual(Object.keys(accountRoles).filter((role) => !roles.includes(role)), ['sales'], kind);
  }
});

function books(accounts: object[], country: object[] = [{ country: 'NZ' }]) {
  const written: unknown[][] = [];
  const recorded: unknown[][] = [];
  const query = async (text: string, values: unknown[] = []) => {
    if (/^INSERT INTO accounts/.test(text)) written.push(values);
    if (/INSERT INTO events/.test(text)) recorded.push(values);
    return { rows: /^SELECT country/.test(text) ? country : /^SELECT 1 FROM accounts/.test(text) ? accounts : [] };
  };
  const database = { withTenant: async (_: string, work: (client: object) => unknown) => work({ query }) } as unknown as Database;
  return { database, written, recorded };
}

test('a ready-made chart goes into empty books only, and a look writes nothing', async () => {
  const by = { user: 'u' };
  const taken = books([{}]);
  const refusal = await addStarterChart(taken.database, 't', 'sole', { by });
  assert.equal('refused' in refusal && refusal.refused[0].code, 'chart_exists');
  const empty = books([]);
  const looked = await addStarterChart(empty.database, 't', 'company', { by, dryRun: true });
  assert.equal('accounts' in looked && looked.accounts.length, starterCharts.company.length);
  assert.deepEqual([taken.written.length, empty.written.length, empty.recorded.length], [0, 0, 0]);
  await addStarterChart(empty.database, 't', 'sole', { by });
  assert.equal(empty.written.length, starterCharts.sole.length);
  assert.equal(empty.recorded.length, 1);
  assert.ok(empty.recorded[0].includes('chart_imported') && empty.recorded[0].includes('starter_sole'));
});

test('only the two kinds are taken, and books not set up are refused', async () => {
  assert.deepEqual(['sole', 'company', 'trust', undefined].map(isStarterKind), [true, true, false, false]);
  const none = books([], []);
  const refusal = await addStarterChart(none.database, 't', 'sole', { by: { user: 'u' } });
  assert.equal('refused' in refusal && refusal.refused[0].code, 'no_books');
  assert.equal(none.written.length, 0);
});
