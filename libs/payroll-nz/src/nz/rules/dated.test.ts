import assert from 'node:assert/strict';
import { globSync } from 'node:fs';
import { test } from 'node:test';
import { addDays, parseDate } from '../../run/dates.ts';
import { ruleOn, type DatedTable } from './dated.ts';
import { nzd } from '../../run/money.ts';
import { minimumWageRates } from './minimum-wage.ts';

function assertOrdered(name: string, rows: DatedTable<unknown>['rows']): void {
  assert.ok(rows.length > 0, name);
  let earlier;
  for (const row of rows) {
    assert.ok(row.from <= row.to, name);
    assert.match(row.source, /^https:\/\/[a-z.]+\.govt\.nz\//, name);
    if (earlier) assert.ok(addDays(earlier.to, 1) <= row.from, name);
    earlier = row;
  }
}

test('the order check catches rows that overlap', () => {
  const [row] = minimumWageRates.rows;
  assert.ok(row);
  const later = { ...row, from: row.to, to: parseDate('2027-12-31') };
  assert.throws(() => assertOrdered('overlap', [row, later]));
});

test('every table in this folder has sourced rows in date order that do not overlap', async () => {
  let checked = 0;
  for (const file of globSync('*.ts', { cwd: import.meta.dirname })) {
    if (file.endsWith('.test.ts')) continue;
    const exported: Record<string, unknown> = await import(`./${file}`);
    for (const [name, table] of Object.entries(exported)) {
      if (typeof table !== 'object') continue;
      assertOrdered(name, (table as DatedTable<unknown>).rows);
      checked += 1;
    }
  }
  assert.ok(checked > 0);
});

test('a row applies from its first day to its last', () => {
  for (const date of ['2026-04-01', '2027-03-31']) {
    const { adult, startingOut, training } = ruleOn(minimumWageRates, parseDate(date)).value;
    const lower = { hour: nzd(1916n), day: nzd(15_328n), week: nzd(76_640n), fortnight: nzd(153_280n) };
    assert.deepEqual(adult, { hour: nzd(2395n), day: nzd(19_160n), week: nzd(95_800n), fortnight: nzd(191_600n) });
    assert.deepEqual(startingOut, lower);
    assert.deepEqual(training, lower);
  }
});

test('each day, week and fortnight rate is 8, 40 and 80 hours at the hourly rate', () => {
  for (const { value } of minimumWageRates.rows) {
    for (const { hour, day, week, fortnight } of Object.values(value)) {
      assert.deepEqual([day.minor, week.minor, fortnight.minor], [hour.minor * 8n, hour.minor * 40n, hour.minor * 80n]);
    }
  }
});

test('a date with no row is refused with what to do', () => {
  for (const date of ['2026-03-31', '2027-04-01']) {
    assert.throws(() => ruleOn(minimumWageRates, parseDate(date)), {
      code: 'minimum-wage-not-entered',
      message: /not handled by this app\. Check the rate/,
    });
  }
});
