import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { addDays, parseDate } from '../../../libs/payroll-nz/src/run/dates.ts';
import { compare, reason } from './compare.ts';
import { parseCsv } from './csv.ts';

const header = 'name,pay_date,frequency,tax_code,gross,paye,student_loan,kiwisaver_rate,kiwisaver_employee,kiwisaver_employer,esct_threshold,esct';
const invented = 'Invented Person,2027-04-01,weekly,M SL,926.28,158.04,55.44,,32.41,32.41,50000,5.60';
const file = (...rows: string[]) => [header, ...rows].join('\n');

test('a pay that matches reports no difference, and other columns are only counted', () => {
  assert.deepEqual(compare([file(invented)]), {
    lines: ['file 1: 1 columns are not read.'],
    rows: 1,
    values: 5,
    differences: 0,
    notCompared: 0,
  });
});

test('a difference names the file, row, field and both amounts and nothing else', () => {
  const report = compare([file(invented, invented.replace('158.04', '158.05').replace('Invented Person', '"Person, Invented"'))]);
  assert.deepEqual(report.lines, ['file 1: 1 columns are not read.', 'file 1 row 3: paye: expected 158.05, ours 158.04']);
  assert.equal(report.differences, 1);
});

test('a row that cannot be worked out says why without repeating its cells', () => {
  const rows = [
    invented.replace('M SL', 'WT'),
    invented.replace('M SL', 'SECRET'),
    invented.replace('weekly', 'SECRET'),
    invented.replace('2027-04-01', '1/4/2027'),
    invented.replace('926.28', 'SECRET'),
    invented.replace(',,32.41', ',7,32.41'),
    invented.replace('50000,5.60', ',5.60'),
    'SECRET,2027-04-01',
    invented.replace('926.28', '-926.28'),
    invented.replace('926.28', '926.281'),
    invented.replace('926.28', '10000000000000'),
    invented.replace('158.04', '-158.04'),
    invented.replace('55.44', '55.444'),
    invented.replace('50000,5.60', '50000,SECRET'),
    invented.replace('50000,5.60', 'SECRET,5.60'),
    invented.replace(',,32.41,32.41,50000', ',,32.41,32.41,-1'),
  ];
  const report = compare([file(...rows)]);
  assert.equal(report.notCompared, rows.length);
  assert.equal(report.differences, 0);
  assert.doesNotMatch(report.lines.join('\n'), /SECRET|Invented|1\/4\/2027/);
  const reasons = [
    'Schedular payments',
    'Not a tax code',
    'frequency is',
    'Not a date',
    'Not an amount',
    'kiwisaver_rate is',
    'esct needs',
    'It does not have as many cells',
    'Not an amount',
    'Not an amount',
    'Not an amount',
    'Not an amount',
    'Not an amount',
    'Not an amount',
    'Not an amount',
    'Not an amount',
  ];
  assert.deepEqual(
    report.lines
      .filter((line) => line.includes(' row '))
      .map((line, at) => line.startsWith(`file 1 row ${at + 2}: not compared: ${reasons[at]}`)),
    reasons.map(() => true),
  );
});

test('a file without the needed columns, with one twice, or left open is not compared', () => {
  const report = compare([
    'pay_date,gross,paye\n1,2,3\n,,\n4,5,6\n',
    'pay_date,frequency,tax_code,gross\n',
    'pay_date,frequency,tax_code,gross,paye,paye\n',
    `${header}\n"SECRET`,
  ]);
  assert.deepEqual(
    report.lines.map((line) => line.replace(/^file \d: not compared: /, '')),
    [
      'needs the columns frequency, tax_code.',
      'needs the columns paye.',
      'has a column twice: paye.',
      'A quoted cell is never closed.',
    ],
  );
  assert.deepEqual([report.rows, report.notCompared], [2, 5]);
  assert.doesNotMatch(report.lines.join('\n'), /SECRET/);
});

test('empty cells are not compared, and an ESCT rate can be given instead of the threshold', () => {
  const columns = 'pay_date,frequency,tax_code,gross,paye,kiwisaver_rate,born_on,kiwisaver_employer,esct_rate,esct';
  const rows = ['2027-04-01,weekly,M,926.28,158.04,none,,0,,', '2027-04-01,weekly,M,926.28,158.04,4,1950-01-01,0.00,17.5,0', ',,,,,,,,,'];
  const report = compare([[columns, ...rows].join('\r\n')]);
  assert.deepEqual([report.rows, report.values, report.differences, report.notCompared], [2, 5, 0, 0]);
});

test('each field is compared with its own figure', () => {
  const columns = 'pay_date,frequency,tax_code,gross,paye,student_loan,kiwisaver_rate,kiwisaver_employee,kiwisaver_employer,esct_rate,esct';
  const report = compare([`${columns}\n2027-04-01,weekly,M SL,926.28,1,2,8,3,4,17.5,5`]);
  assert.deepEqual(report.lines, [
    'file 1 row 2: paye: expected 1.00, ours 158.04',
    'file 1 row 2: student_loan: expected 2.00, ours 55.44',
    'file 1 row 2: kiwisaver_employee: expected 3.00, ours 74.10',
    'file 1 row 2: kiwisaver_employer: expected 4.00, ours 32.41',
    'file 1 row 2: esct: expected 5.00, ours 5.60',
  ]);
});

test('what was not compared is said: absent columns, a row with no amount and a date without rules', () => {
  const columns = 'pay_date,frequency,tax_code,gross,paye';
  const report = compare([`${columns}\n2027-04-01,weekly,M,926.28,\n2026-03-31,weekly,M,926.28,1`]);
  assert.equal(report.lines[0], 'file 1: has no column student_loan, kiwisaver_employee, kiwisaver_employer, esct, so it is not compared.');
  assert.equal(report.lines[1], 'file 1 row 2: not compared: It has no PAYE amount: write 0 where none was deducted.');
  assert.match(report.lines[2]!, /^file 1 row 3: not compared: A date the app has no rules for yet/);
  assert.deepEqual([report.rows, report.values, report.notCompared], [2, 0, 2]);
});

test('an unexpected error is named and its message withheld', () => {
  assert.equal(reason(new TypeError('SECRET')), 'An unexpected TypeError: its message is withheld as it may hold data.');
});

test('the command counts the files it does not read and does not end cleanly', () => {
  const folder = mkdtempSync(join(tmpdir(), 'pays-'));
  try {
    const command = () => spawnSync(process.execPath, [join(import.meta.dirname, 'compare-main.ts'), folder], { encoding: 'utf8' });
    const header = 'pay_date,frequency,tax_code,gross,paye\n';
    writeFileSync(join(folder, 'one.csv'), header);
    assert.equal(command().status, 1);
    writeFileSync(join(folder, 'one.csv'), `${header}2027-04-01,weekly,M,926.28,158.04\n`);
    assert.equal(command().status, 0);
    writeFileSync(join(folder, '.two.txt'), 'SECRET');
    mkdirSync(join(folder, 'three.csv'));
    writeFileSync(join(folder, '.DS_Store'), '');
    const { status, stdout } = command();
    assert.equal(status, 1);
    assert.match(stdout, /^2 entries that are not \.csv files are not read\.$/m);
    assert.doesNotMatch(stdout, /SECRET|two\.txt|three/);
  } finally {
    rmSync(folder, { recursive: true });
  }
});

test('the script refuses a folder inside a repository and otherwise gives the container no network and nothing to write', () => {
  const script = join(import.meta.dirname, '../compare.sh');
  const work = mkdtempSync(join(tmpdir(), 'script-'));
  const root = realpathSync(join(import.meta.dirname, '../../..'));
  try {
    writeFileSync(join(work, 'docker'), '#!/bin/sh\nprintf "%s\\n" "$@"\n', { mode: 0o755 });
    const command = (folder: string) =>
      spawnSync('sh', [script, folder], { encoding: 'utf8', env: { PATH: `${work}:${process.env['PATH']}` } });
    const refused = command(import.meta.dirname);
    assert.deepEqual([refused.status, refused.stdout], [2, '']);
    assert.match(refused.stderr, /inside a repository/);
    const run = command(work).stdout.trimEnd().split('\n');
    const mounts = run.filter((_, at) => run[at - 1] === '-v');
    assert.deepEqual(run.slice(0, 5), ['run', '--rm', '--network', 'none', '--read-only']);
    assert.deepEqual(
      mounts,
      [
        `${root}/apps/payroll-nz:/work/apps/payroll-nz:ro`,
        `${root}/libs/payroll-nz:/work/libs/payroll-nz:ro`,
        `${root}/package.json:/work/package.json:ro`,
        `${realpathSync(work)}:/data:ro`,
      ],
    );
    assert.deepEqual(run.slice(-7, -3), ['-w', '/work', '--entrypoint', 'node']);
    assert.deepEqual(run.slice(-2), ['apps/payroll-nz/src/compare-main.ts', '/data']);
    assert.equal(run.length, 5 + mounts.length * 2 + 7);
    assert.match(run.at(-3)!, /^node:/);
  } finally {
    rmSync(work, { recursive: true });
  }
});

test('a byte order mark and a doubled quote inside a quoted cell are read', () => {
  assert.deepEqual(parseCsv('\uFEFFpay_date,"a ""b"", c"\r\n1,2'), [['pay_date', 'a "b", c'], ['1', '2']]);
});

test('an ESCT rate that is not one of the rates is refused', () => {
  const report = compare([`pay_date,frequency,tax_code,gross,paye,esct_rate,esct\n2027-04-01,weekly,M,926.28,158.04,20,5.60`]);
  assert.match(report.lines.at(-1)!, /^file 1 row 2: not compared: esct_rate is/);
});

test('each KiwiSaver rate and each way of giving the ESCT rate is applied', () => {
  const columns = 'pay_date,frequency,tax_code,gross,paye,kiwisaver_rate,kiwisaver_employee,kiwisaver_employer,esct_rate,esct_threshold,esct';
  const pay = (rate: string, employee: string, employer: string, percent: string, threshold: string, esct: string) =>
    `2027-04-01,weekly,M,926.28,158.04,${rate},${employee},${employer},${percent},${threshold},${esct}`;
  const report = compare([
    [
      columns,
      pay('3', '27.78', '27.78', '', '', ''),
      pay('3.5', '32.41', '32.41', '10.5', '', '3.36'),
      pay('6', '55.57', '32.41', '', '18000', '3.36'),
      pay('10', '92.62', '32.41', '', '50000', '5.60'),
      pay('5', '1', '', '', '', ''),
      pay('', '32.41', '', '20', '', '5.60'),
      pay('', '32.41', '', '', '', '5.60'),
    ].join('\n'),
  ]);
  assert.deepEqual(
    report.lines.filter((line) => line.startsWith('file 1 row')).map((line) => line.split(':')[0]),
    ['file 1 row 6', 'file 1 row 7', 'file 1 row 8'],
  );
  assert.deepEqual([report.values, report.differences, report.notCompared], [15, 0, 3]);
});

test('the comparison imports Node, itself and the payroll library and nothing else', () => {
  const names = ['compare-main.ts'];
  for (const name of names) {
    const source = readFileSync(join(import.meta.dirname, name), 'utf8');
    for (const [, from = ''] of source.matchAll(/(?:\bfrom|\bimport|\brequire\()\s*\(?\s*['"]([^'"]+)['"]/g)) {
      assert.match(from, /^(node:|\.\/[a-z-]+\.ts$|\.\.\/\.\.\/\.\.\/libs\/payroll-nz\/src\/)/, `${name} imports ${from}`);
      if (from.startsWith('./') && !names.includes(from.slice(2))) names.push(from.slice(2));
    }
  }
  assert.deepEqual(names.sort(), ['compare-main.ts', 'compare.ts', 'csv.ts', 'leave.ts']);
});

const leaveHeader = 'period_start,period_end,gross,leave_days,leave_pay,employed_since,days_in_week,ordinary_weekly_pay';
const day = (days: number) => addDays(parseDate('2026-03-02'), days);
const worked = Array.from({ length: 52 }, (_, week) => `${day(week * 7)},${day(week * 7 + 6)},1000,,,,,`);
const holiday = (paid: string, changes: Readonly<Record<number, string>> = {}) => {
  const cells = [day(364), day(370), paid, '5', paid, '2025-03-01', '5', '900'];
  return cells.map((cell, index) => changes[index] ?? cell).join(',');
};
const history = (...rows: string[]) => [leaveHeader, ...rows].join('\n');

test('holiday pay is worked out from the 52 weeks of pay before it', () => {
  assert.deepEqual(compare([history(holiday('1000'), ...worked)]), { lines: [], rows: 53, values: 1, differences: 0, notCompared: 0 });
  assert.deepEqual(compare([history(...worked, holiday('900'))]).lines, ['file 1 row 54: leave_pay: expected 900.00, ours 1000.00']);
});

test('the ordinary weekly pay is used when it is the higher', () => {
  const report = compare([history(...worked, holiday('1100', { 7: '1100' }))]);
  assert.deepEqual([report.values, report.differences, report.notCompared], [1, 0, 0]);
});

test('part of a day is paid as that part of the week', () => {
  const report = compare([history(...worked, holiday('500', { 3: '2.5' }))]);
  assert.deepEqual([report.values, report.differences, report.notCompared], [1, 0, 0]);
});

test('a pay older than 12 months is left out, and someone newer is averaged since they started', () => {
  const older = `${day(-7)},${day(-1)},99000,,,,,`;
  const olderToo = compare([history(older, ...worked, holiday('1000'))]);
  assert.deepEqual([olderToo.values, olderToo.differences, olderToo.notCompared], [1, 0, 0]);
  const newer = compare([history(...worked.slice(42), holiday('1000', { 5: day(294) }))]);
  assert.deepEqual([newer.values, newer.differences, newer.notCompared], [1, 0, 0]);
});

test('the history must cover 52 weeks', () => {
  const startingOn = (date: number) => history(`${day(date)},${day(6)},1000,,,,,`, ...worked.slice(1), holiday('1000'));
  assert.equal(compare([startingOn(-1)]).values, 1);
  assert.equal(compare([startingOn(0)]).values, 1);
  assert.equal(compare([startingOn(1)]).notCompared, 1);
});

test('a history kept since employment began may go back further than the holiday needs', () => {
  const earlier = Array.from({ length: 60 }, (_, week) => `${day((week - 60) * 7)},${day((week - 60) * 7 + 6)},5000,,,,,`);
  const report = compare([history(...earlier, ...worked, holiday('1000', { 5: day(-420) }))]);
  assert.deepEqual([report.values, report.differences, report.notCompared], [1, 0, 0]);
});

test('someone who started part way through a pay period is averaged from that day', () => {
  const report = compare([history(...worked.slice(42), holiday('1000', { 5: day(297) }))]);
  assert.deepEqual([report.values, report.differences, report.notCompared], [1, 0, 0]);
});

test('a pay period that cannot be read is named by its own row, and tax columns are not passed over', () => {
  const report = compare([history('2025-01-01,SECRET,1000,,,,,', ...worked, holiday('1000'))]);
  assert.match(report.lines.join('\n'), /file 1 row 2: not compared: period_end: Not a date/);
  assert.match(report.lines.join('\n'), /file 1 row 55: not compared: Another pay period in the file cannot be read/);
  assert.doesNotMatch(report.lines.join('\n'), /SECRET/);
  const mixed = compare([`${leaveHeader},paye\n${[...worked, holiday('1000')].join(',\n')},`]);
  assert.deepEqual([mixed.values, mixed.notCompared], [1, 1]);
  assert.deepEqual(mixed.lines, ['file 1: 1 columns are not read.', 'file 1: paye not compared in a file with leave_days: remove those columns to pass.']);
});

test('a pay period without leave needs its dates and its gross too', () => {
  const report = compare([history('2025-01-01,2025-01-07,,,,,,', ...worked, holiday('1000'))]);
  assert.match(report.lines.join('\n'), /file 1 row 2: not compared: A pay period needs gross/);
});

test('a row with the wrong number of cells is left out of the history', () => {
  const report = compare([history(...worked.slice(0, 51), `${worked[51]},`, holiday('1000'))]);
  assert.deepEqual([report.values, report.notCompared], [0, 2]);
});

test('holiday pay is not compared without an unbroken history and every figure', () => {
  const cases: readonly [string, RegExp][] = [
    [history(holiday('1000')), /no pay period before/],
    [history(...worked, holiday('1000', { 5: day(400) })), /must end on or after/],
    [history(`${day(-400)},${day(363)},1000,,,,,`, holiday('1000')), /do not run unbroken/],
    [history(...worked.slice(10), holiday('1000')), /do not run unbroken/],
    [history(...worked.slice(0, 20), ...worked.slice(21), holiday('1000')), /do not run unbroken/],
    [history(...worked.slice(0, 51), holiday('1000')), /do not run unbroken/],
    [history(...worked, worked[51]!, holiday('1000')), /do not run unbroken/],
    [history(...worked, holiday('1000', { 7: '' })), /needs ordinary_weekly_pay/],
    ...['period_start', 'period_end', 'gross', 'leave_days', 'leave_pay', 'employed_since', 'days_in_week'].map(
      (column, index): [string, RegExp] => [history(...worked, holiday('1000', { [index]: '' })), new RegExp(`needs ${column}`)],
    ),
    [history(`${day(-7)},${day(0)},1000,,,,,`, ...worked, holiday('1000')), /do not run unbroken/],
    [history(...worked, holiday('1000', { 3: '0' })), /must be more than zero/],
    [history(...worked, holiday('1000', { 6: '0' })), /must be more than zero/],
    [history(...worked, holiday('1000', { 3: '-5' })), /leave_days is a number of days/],
    [history(...worked, holiday('1000', { 3: '2.555' })), /leave_days is a number of days/],
    [history(...worked, holiday('1000', { 3: 'SECRET' })), /leave_days is a number of days/],
    [history(...worked, holiday('1000', { 0: 'SECRET' })), /Not a date/],
    [history(...worked, holiday('1000', { 4: 'SECRET' })), /leave_pay: Not an amount/],
    [history(...worked, holiday('1000', { 5: 'SECRET' })), /Not a date/],
  ];
  for (const [text, why] of cases) {
    const report = compare([text]);
    assert.deepEqual([report.values, report.notCompared], [0, 1]);
    assert.match(report.lines.join('\n'), why);
    assert.doesNotMatch(report.lines.join('\n'), /SECRET/);
  }
});
