import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDate } from '../../../../../nz-values/src/dates.ts';
import { nzd } from '../../../../../nz-values/src/money.ts';
import { employmentAmendmentFile, employmentInformationFile, type EmploymentInformation, type PayLine } from './employment-information.ts';

const aroha: PayLine = {
  irdNumber: '49091850',
  name: 'Aroha Example',
  startedOn: parseDate('2027-03-24'),
  endedOn: parseDate('2027-05-01'),
  periodFrom: parseDate('2027-03-22'),
  periodTo: parseDate('2027-03-28'),
  payCycle: 'weekly',
  minutesPaid: 2250n,
  taxCode: 'M SL',
  oneOffTaxedAtLowestRate: false,
  gross: nzd(92_628n),
  taxWithheld: nzd(15_804n),
  loanRepayment: nzd(5_544n),
  employeeContribution: nzd(3_241n),
  employerContribution: nzd(3_241n),
  taxOnEmployerContribution: nzd(560n),
};

const ben: PayLine = {
  ...aroha,
  irdNumber: null,
  name: 'Ben Example',
  startedOn: null,
  endedOn: null,
  minutesPaid: null,
  taxCode: 'ND',
  taxWithheld: nzd(43_364n),
  loanRepayment: nzd(0n),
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
  lines: [aroha, ben],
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
  const [header] = rows({ ...file, finalReturn: true, lines: 'nil' });
  assert.deepEqual(header!.slice(3, 5), ['Y', 'Y']);
  assert.equal(header![9], '0');
  assert.equal(rows({ ...file, lines: 'nil' }).length, 2);
  assert.throws(() => employmentInformationFile({ ...file, lines: [] }), { code: 'invalid-file-field' });
});

test('the lump sum indicator is set only for a one-off pay taxed at the lowest rate', () => {
  const indicator = (oneOffTaxedAtLowestRate: boolean) => rows({ ...file, lines: [{ ...aroha, oneOffTaxedAtLowestRate }] })[1]![13];
  assert.equal(indicator(true), '1');
  assert.equal(indicator(false), '0');
});

test('what myIR would reject or misread is refused', () => {
  const refused = (change: Partial<PayLine>, code: string) =>
    assert.throws(() => employmentInformationFile({ ...file, lines: [{ ...aroha, ...change }] }), { code });
  for (const name of ['Tāne Example', 'Example, Aroha', 'Aroha "A" Example', 'Aroha [Example]', 'Aroha\\Example', ' Aroha', 'Aroha\nDEI', '=1+1', '+Aroha', '-Aroha', '@Aroha', '', 'a'.repeat(256)]) {
    refused({ name }, 'invalid-file-field');
  }
  refused({ irdNumber: '49091851' }, 'invalid-ird-number');
  refused({ irdNumber: null }, 'invalid-ird-number');
  refused({ minutesPaid: -1n }, 'invalid-file-field');
  refused({ periodFrom: parseDate('2027-03-29') }, 'invalid-date');
  refused({ taxCode: 'CAE' }, 'invalid-tax-code');
  refused({ taxCode: 'M  SL' }, 'invalid-tax-code');
  for (const amount of ['gross', 'taxWithheld', 'loanRepayment', 'employeeContribution', 'employerContribution', 'taxOnEmployerContribution'] as const) {
    refused({ [amount]: nzd(-1n) }, 'invalid-amount');
  }
  refused({ taxOnEmployerContribution: nzd(3_242n) }, 'invalid-amount');
  const employer = (change: Partial<EmploymentInformation['employer']>) => () =>
    employmentInformationFile({ ...file, employer: { ...file.employer, ...change } });
  assert.throws(employer({ contactName: 'A'.repeat(21) }), { code: 'invalid-file-field' });
  assert.throws(employer({ contactPhone: '+64 4 555 0100' }), { code: 'invalid-file-field' });
  assert.throws(employer({ contactPhone: '04 555 010012' }), { code: 'invalid-file-field' });
  assert.throws(employer({ contactEmail: 'pay@@example.com' }), { code: 'invalid-file-field' });
  assert.throws(employer({ contactEmail: 'pay..roll@example.com' }), { code: 'invalid-file-field' });
});

test('each tax code is written as FILE 5.3 spells it', () => {
  for (const taxCode of ['M', 'ME', 'M SL', 'ME SL', 'SB', 'S', 'SH', 'ST', 'SA', 'SB SL', 'S SL', 'SH SL', 'ST SL', 'SA SL', 'STC']) {
    assert.equal(rows({ ...file, lines: [{ ...aroha, taxCode }] })[1]![3], taxCode);
  }
});

test('the longest names and addresses, the ends of the pay period and part hours are filed as given', () => {
  const employee = {
    ...aroha,
    name: "O'Example-".padEnd(255, 'a'),
    startedOn: aroha.periodFrom,
    endedOn: aroha.periodTo,
    minutesPaid: 1n,
  };
  const address = `${'a'.repeat(48)}@example.com`;
  const [header, row] = rows({
    ...file,
    employer: { ...file.employer, contactName: 'A'.repeat(20), contactEmail: address, payrollPackage: 'P'.repeat(80) },
    lines: [employee],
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
  assert.equal(rows({ ...file, payDate: parseDate('2028-03-31'), lines: 'nil' }).length, 2);
  for (const payDate of ['2027-03-31', '2028-04-01']) {
    assert.throws(() => employmentInformationFile({ ...file, payDate: parseDate(payDate), lines: 'nil' }), {
      code: 'no-file-layout-for-date',
    });
  }
});

test('each pay cycle is written as FILE 3.4.2 spells it', () => {
  const cycles = [['weekly', 'WK'], ['fortnightly', 'FT'], ['four-weekly', '4W'], ['monthly', 'MT']] as const;
  for (const [payCycle, code] of cycles) {
    assert.equal(rows({ ...file, lines: [{ ...aroha, payCycle }] })[1]![8], code);
  }
});

test('a start date before the pay period is not filed, and one employee can have two lines', () => {
  const secondary: PayLine = { ...aroha, startedOn: parseDate('2027-03-21'), taxCode: 'S' };
  const [header, ...lines] = rows({ ...file, lines: [aroha, secondary] });
  assert.equal(header![9], '2');
  assert.equal(header![10], '185256');
  assert.deepEqual(lines.slice(0, 2).map((row) => [row[1], row[3], row[4]]), [
    ['049091850', 'M SL', '20270324'],
    ['049091850', 'S', ''],
  ]);
});

test('a refusal says which employee it is about, by place in the list and not by name', () => {
  assert.throws(() => employmentInformationFile({ ...file, lines: [aroha, { ...ben, name: 'Tāne Example' }] }), (error: Error) => {
    assert.match(error.message, /^Employee 2 in the list: An employee name /);
    return !error.message.includes('Tāne');
  });
});

test('a final return with employees and part hours', () => {
  const [header, row] = rows({ ...file, finalReturn: true, lines: [{ ...aroha, minutesPaid: 2n }] });
  assert.deepEqual(header!.slice(3, 5), ['Y', 'N']);
  assert.equal(row![9], '3');
});

const nil = ',,,,,,,,,0,0,0,0,0,0,0,0,,0,0,0,0,0,0,0,0,0';
const { employer, payDate } = file;

test('an amendment pairs what was filed with what replaces it, as FILE 3.5 lays them out', () => {
  const corrected = { ...aroha, minutesPaid: 2400n };
  const [, filedLine] = employmentInformationFile({ ...file, lines: [aroha] }).split('\r\n');
  const [, correctedLine] = employmentInformationFile({ ...file, lines: [corrected] }).split('\r\n');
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

test('an amendment with nothing in it, or with a line that cannot be filed, is refused', () => {
  assert.throws(() => employmentAmendmentFile({ employer, payDate, changes: [] }), { code: 'invalid-file-field' });
  const backwards: PayLine = { ...aroha, periodTo: parseDate('2027-03-21') };
  for (const [changes, message] of [
    [[{ filed: aroha, corrected: backwards }], /^Change 1, corrected line, in the list: /],
    [[{ filed: backwards, corrected: aroha }], /^Change 1, filed line, in the list: /],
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
