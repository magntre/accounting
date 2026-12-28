import assert from 'node:assert/strict';
import { test } from 'node:test';
import { written } from '../runs/stored.ts';
import { plainFiles, readMe } from './plain.ts';

const nzd = (minor: bigint) => ({ minor, currency: 'NZD' });
const row = (name: string, values: Record<string, string>) =>
  plainFiles.find((file) => file.name === `plain/${name}.csv`)!.row({ code: 'E1', name: 'Invented', role: 'Cook', ...values });

test('a pay is written by code and name, in dollars, with its other deductions added up', () => {
  const pay = written({
    gross: nzd(100005n),
    paye: nzd(12000n),
    studentLoan: nzd(0n),
    kiwisaverEmployee: nzd(3500n),
    deductions: [{ name: 'one', amount: nzd(1000n) }, { name: 'two', amount: nzd(5n) }],
    net: nzd(83500n),
    kiwisaverEmployer: nzd(3500n),
    esct: nzd(612n),
  });
  const cells = row('4-pays', { date: '2027-04-09', from: '2027-04-01', to: '2027-04-07', approved: 'yes', replaced: 'no', paidOn: '2027-04-09', filedOn: '2027-04-12', pay, alternative: '2027-04-02' });
  assert.equal(cells.length, plainFiles[3]!.columns.length);
  assert.deepEqual(cells.slice(0, 10), ['2027-04-09', '2027-04-01', '2027-04-07', 'E1', 'Invented', 'Cook', 'yes', 'no', '2027-04-09', '2027-04-12']);
  assert.equal(cells.at(-1), '2027-04-02');
  assert.deepEqual(
    cells.slice(10, -1).map((cell) => (cell as { number: string }).number),
    ['1000.05', '120.00', '0.00', '35.00', '10.05', '835.00', '35.00', '6.12'],
  );
});

test('hours and rates are written with their decimals', () => {
  const hours = row('5-hours', { date: '2027-04-01', ordinary: '27000', overtime: '0', approved: 'no' });
  assert.deepEqual(hours.slice(4), [{ number: '7.5' }, { number: '0' }, 'no']);
  assert.deepEqual(row('3-terms', { rate: '2405' })[4], { number: '24.05' });
  assert.deepEqual(row('3-terms', { rate: '-5' })[4], { number: '-0.05' });
});

test('every row has its columns and the read-me describes each file under its name', () => {
  for (const file of plainFiles) {
    const lines = file.columns.map(([column, meaning]) => `  ${column}: ${meaning}`);
    assert.ok(readMe().includes([file.name, file.about, ...lines].join('\n')), file.name);
    if (file.name === 'plain/4-pays.csv') continue;
    const empty = { rate: '1', ordinary: '1', overtime: '1', hours: '1' };
    assert.equal(row(file.name.slice(6, -4), empty).length, file.columns.length, file.name);
  }
});
