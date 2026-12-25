import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDate } from '../../run/dates.ts';
import { nzd } from '../../run/money.ts';
import { calculatePay, type PayRun } from '../calc/pay-run.ts';
import { parseTaxCode, taxCodeText } from '../calc/tax-code.ts';
import { employmentAmendmentFile, employmentInformationFile, type EmployeePay, type EmploymentInformation } from './employment-information.ts';

const week: PayRun = {
  payDate: parseDate('2027-04-01'),
  calculatedOn: parseDate('2027-03-31'),
  period: { from: parseDate('2027-03-22'), to: parseDate('2027-03-28') },
  frequency: 'weekly',
  taxCode: parseTaxCode('M SL'),
  bornOn: parseDate('1990-05-05'),
  minimumWage: 'adult',
  payFixedBy: 'hour-or-piece',
  earnings: [{ kind: 'other-pay', name: 'Wages', amount: nzd(92_628n), minutes: 1800n }],
  endsEmployment: false,
  earlierPays: [],
  kiwisaver: { membership: 'member', notices: [], employerUsesReducedRate: false, contribution: 'on-top-of-pay' },
  esct: { thresholdAmount: nzd(4_800_000n), pastEmployee: false },
  deductions: [],
};

const aroha: EmployeePay = {
  irdNumber: '49091850',
  name: 'Aroha Example',
  startedOn: parseDate('2027-03-24'),
  endedOn: parseDate('2027-05-01'),
  minutesPaid: 2250n,
  pay: calculatePay(week),
};

const ben: EmployeePay = {
  ...aroha,
  irdNumber: null,
  name: 'Ben Example',
  startedOn: null,
  endedOn: null,
  minutesPaid: null,
  pay: calculatePay({ ...week, taxCode: parseTaxCode('ND') }),
};

const file: EmploymentInformation = {
  employer: {
    irdNumber: '35901981',
    contactName: 'Pat Payroll',
    contactPhone: '04 555 0100',
    contactEmail: 'pay@example.com',
    payrollPackage: 'Magntre_Payroll_0.1',
  },
  payDate: parseDate('2027-04-01'),
  finalReturn: false,
  employees: [aroha, ben],
};

const rows = (input: EmploymentInformation) => employmentInformationFile(input).split('\r\n').map((row) => row.split(','));

test('a header of 28 fields and a line of 27 for each employee, in cents, as FILE 3.4.2 lays them out', () => {
  assert.equal(
    employmentInformationFile(file),
    'HEI2,035901981,20270401,N,N,,Pat Payroll,04 555 0100,pay@example.com,2,185256,0,0,59168,0,0,5544,0,0,6482,5362,1120,77676,0,0,0,Magntre_Payroll_0.1,0001\r\n' +
      'DEI,049091850,Aroha Example,M SL,20270324,,20270322,20270328,WK,3750,92628,0,0,0,15804,0,0,,5544,0,0,3241,2681,560,0,0,0\r\n' +
      'DEI,000000000,Ben Example,ND,,,20270322,20270328,WK,0,92628,0,0,0,43364,0,0,,0,0,0,3241,2681,560,0,0,0\r\n',
  );
  assert.deepEqual(rows(file).map(({ length }) => length), [28, 27, 27, 1]);
});

test('a nil return is a header alone, and is only made when asked for', () => {
  const [header] = rows({ ...file, finalReturn: true, employees: 'nil' });
  assert.deepEqual(header!.slice(3, 5), ['Y', 'Y']);
  assert.equal(header![9], '0');
  assert.equal(rows({ ...file, employees: 'nil' }).length, 2);
  assert.throws(() => employmentInformationFile({ ...file, employees: [] }), { code: 'invalid-file-field' });
});

test('the lump sum indicator is set only for an extra pay taxed at the lowest rate', () => {
  const bonus = (earlier: bigint) =>
    calculatePay({
      ...week,
      taxCode: parseTaxCode('M'),
      earnings: [{ kind: 'extra', name: 'Bonus', amount: nzd(10_000n) }],
      earlierPays: earlier === 0n ? [] : [{ paidOn: parseDate('2027-03-25'), gross: nzd(earlier) }],
    });
  const indicator = (earlier: bigint) =>
    rows({ ...file, employees: [{ ...aroha, pay: bonus(earlier) }] })[1]![13];
  assert.equal(indicator(0n), '1');
  assert.equal(indicator(100_000n), '0');
});

test('what myIR would reject or misread is refused', () => {
  const refused = (change: Partial<EmployeePay>, code: string) =>
    assert.throws(() => employmentInformationFile({ ...file, employees: [{ ...aroha, ...change }] }), { code });
  for (const name of ['Tāne Example', 'Example, Aroha', 'Aroha "A" Example', 'Aroha [Example]', 'Aroha\\Example', ' Aroha', 'Aroha\nDEI', '=1+1', '+Aroha', '-Aroha', '@Aroha', '', 'a'.repeat(256)]) {
    refused({ name }, 'invalid-file-field');
  }
  refused({ irdNumber: '49091851' }, 'invalid-ird-number');
  refused({ irdNumber: null }, 'invalid-ird-number');
  refused({ minutesPaid: -1n }, 'invalid-file-field');
  refused({ pay: { ...aroha.pay, payDate: parseDate('2027-04-02') } }, 'invalid-date');
  const employer = (change: Partial<EmploymentInformation['employer']>) => () =>
    employmentInformationFile({ ...file, employer: { ...file.employer, ...change } });
  assert.throws(employer({ contactName: 'A'.repeat(21) }), { code: 'invalid-file-field' });
  assert.throws(employer({ contactPhone: '+64 4 555 0100' }), { code: 'invalid-file-field' });
  assert.throws(employer({ contactPhone: '04 555 010012' }), { code: 'invalid-file-field' });
  assert.throws(employer({ contactEmail: 'pay@@example.com' }), { code: 'invalid-file-field' });
  assert.throws(employer({ contactEmail: 'pay..roll@example.com' }), { code: 'invalid-file-field' });
});

test('each tax code is written as FILE 5.3 spells it', () => {
  for (const code of ['M', 'ME', 'M SL', 'ME SL', 'SB', 'S', 'SH', 'ST', 'SA', 'SB SL', 'S SL', 'SH SL', 'ST SL', 'SA SL', 'ND']) {
    assert.equal(taxCodeText(parseTaxCode(code)), code);
  }
  const tailored = { kind: 'tailored', from: week.payDate, to: week.payDate, rateBasisPoints: 1500n, studentLoan: null } as const;
  assert.equal(taxCodeText(tailored), 'STC');
});

test('the longest names and addresses, the ends of the pay period and part hours are filed as given', () => {
  const employee = {
    ...aroha,
    name: "O'Example-".padEnd(255, 'a'),
    startedOn: week.period.from,
    endedOn: week.period.to,
    minutesPaid: 1n,
  };
  const address = `${'a'.repeat(48)}@example.com`;
  const [header, row] = rows({
    ...file,
    employer: { ...file.employer, contactName: 'A'.repeat(20), contactEmail: address, payrollPackage: 'P'.repeat(80) },
    employees: [employee],
  });
  assert.equal(header![8], address);
  assert.equal(row![2], employee.name);
  assert.deepEqual(row!.slice(4, 6), ['20270322', '20270328']);
  assert.equal(row![9], '2');
  for (const change of [{ contactEmail: `a${address}` }, { payrollPackage: 'P'.repeat(81) }, { payrollPackage: 'Pay,1' }, { irdNumber: '35901982' }]) {
    assert.throws(() => employmentInformationFile({ ...file, employer: { ...file.employer, ...change } }), {
      code: 'irdNumber' in change ? 'invalid-ird-number' : 'invalid-file-field',
    });
  }
});

test('a pay date outside the specification is refused', () => {
  assert.equal(rows({ ...file, payDate: parseDate('2028-03-31'), employees: 'nil' }).length, 2);
  for (const payDate of ['2027-03-31', '2028-04-01']) {
    assert.throws(() => employmentInformationFile({ ...file, payDate: parseDate(payDate), employees: 'nil' }), {
      code: 'no-file-layout-for-date',
    });
  }
});

test('each pay cycle is written as FILE 3.4.2 spells it', () => {
  const cycles = [['weekly', 'WK'], ['fortnightly', 'FT'], ['four-weekly', '4W'], ['monthly', 'MT']] as const;
  for (const [frequency, code] of cycles) {
    const employee = { ...aroha, pay: { ...aroha.pay, frequency } };
    assert.equal(rows({ ...file, employees: [employee] })[1]![8], code);
  }
});

test('a start date before the pay period is not filed, and one employee can have two lines', () => {
  const secondary = { ...aroha, startedOn: parseDate('2027-03-21'), pay: calculatePay({ ...week, taxCode: parseTaxCode('S') }) };
  const [header, ...lines] = rows({ ...file, employees: [aroha, secondary] });
  assert.equal(header![9], '2');
  assert.equal(header![10], '185256');
  assert.deepEqual(lines.slice(0, 2).map((row) => [row[1], row[3], row[4]]), [
    ['049091850', 'M SL', '20270324'],
    ['049091850', 'S', ''],
  ]);
});

test('a refusal says which employee it is about, by place in the list and not by name', () => {
  assert.throws(() => employmentInformationFile({ ...file, employees: [aroha, { ...ben, name: 'Tāne Example' }] }), (error: Error) => {
    assert.match(error.message, /^Employee 2 in the list: An employee name /);
    return !error.message.includes('Tāne');
  });
});

test('a final return with employees, part hours and a tailored code with a student loan', () => {
  const studentLoan = { rateBasisPoints: 1200n, aboveThreshold: false };
  const taxCode = { kind: 'tailored', from: week.payDate, to: week.payDate, rateBasisPoints: 1500n, studentLoan } as const;
  const tailored = { ...aroha, minutesPaid: 2n, pay: { ...aroha.pay, taxCode } };
  const [header, row] = rows({ ...file, finalReturn: true, employees: [tailored] });
  assert.equal(row![3], 'STC');
  assert.deepEqual(header!.slice(3, 5), ['Y', 'N']);
  assert.equal(row![9], '3');
});

const nil = ',,,,,,,,,0,0,0,0,0,0,0,0,,0,0,0,0,0,0,0,0,0';
const { employer, payDate } = file;

test('an amendment pairs what was filed with what replaces it, as FILE 3.5 lays them out', () => {
  const corrected = { ...aroha, minutesPaid: 2400n };
  const [, filedLine] = employmentInformationFile({ ...file, employees: [aroha] }).split('\r\n');
  const [, correctedLine] = employmentInformationFile({ ...file, employees: [corrected] }).split('\r\n');
  const fields = (row: string | undefined) => row!.slice('DEI'.length);
  assert.equal(
    employmentAmendmentFile({
      employer,
      payDate,
      changes: [
        { filed: aroha, corrected },
        { filed: null, corrected: aroha },
        { filed: aroha, corrected: null },
      ],
    }),
    [
      'EIA2,035901981,20270401,,Pat Payroll,04 555 0100,0001',
      `DTI${fields(filedLine)}`,
      `DAI${fields(correctedLine)}`,
      `DTI${nil}`,
      `DAI${fields(filedLine)}`,
      `DTI${fields(filedLine)}`,
      `DAI${nil}`,
      '',
    ].join('\r\n'),
  );
  assert.equal(`DTI${nil}`.split(',').length, filedLine!.split(',').length);
});

test('an amendment with nothing in it, or for a pay of another day, is refused', () => {
  assert.throws(() => employmentAmendmentFile({ employer, payDate, changes: [] }), { code: 'invalid-file-field' });
  const otherDay = { ...aroha, pay: { ...aroha.pay, payDate: parseDate('2027-04-08') } };
  for (const [changes, message] of [
    [[{ filed: aroha, corrected: otherDay }], /^Change 1, corrected line, in the list: /],
    [[{ filed: otherDay, corrected: aroha }], /^Change 1, filed line, in the list: /],
  ] as const) {
    assert.throws(() => employmentAmendmentFile({ employer, payDate, changes }), { code: 'invalid-date', message });
  }
  assert.throws(() => employmentAmendmentFile({ employer, payDate: parseDate('2027-03-31'), changes: [] }), {
    code: 'no-file-layout-for-date',
  });
});

test('a phone number that would start with a hyphen is refused', () => {
  assert.throws(
    () => employmentAmendmentFile({ employer: { ...employer, contactPhone: '-1-1' }, payDate, changes: [{ filed: aroha, corrected: null }] }),
    { code: 'invalid-file-field' },
  );
});
