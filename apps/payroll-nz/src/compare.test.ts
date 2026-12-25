import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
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
  assert.match(report.lines[2]!, /^file 1 row 3: not compared: A date with no rules table/);
  assert.deepEqual([report.rows, report.values, report.notCompared], [2, 0, 2]);
});

test('an unexpected error is named and its message withheld', () => {
  assert.equal(reason(new TypeError('SECRET')), 'An unexpected TypeError: its message is withheld as it may hold data.');
});

test('the command counts the files it does not read and does not end cleanly', () => {
  const folder = mkdtempSync(join(tmpdir(), 'pays-'));
  try {
    const command = () => spawnSync(process.execPath, [join(import.meta.dirname, 'main.ts'), folder], { encoding: 'utf8' });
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
    assert.deepEqual(run.slice(-2), ['apps/payroll-nz/src/main.ts', '/data']);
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

test('the app imports Node, itself and the payroll library and nothing else', () => {
  for (const name of readdirSync(import.meta.dirname).filter((file) => file.endsWith('.ts'))) {
    const source = readFileSync(join(import.meta.dirname, name), 'utf8');
    for (const [, from] of source.matchAll(/(?:\bfrom|\bimport|\brequire\()\s*\(?\s*['"]([^'"]+)['"]/g)) {
      assert.match(from!, /^(node:|\.\/|\.\.\/\.\.\/\.\.\/libs\/payroll-nz\/src\/)/, `${name} imports ${from}`);
    }
  }
});
