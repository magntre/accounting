import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseTaxCode } from '../calc/tax-code.ts';
import { parseDate } from '../../run/dates.ts';
import { employeeDetailsFile, type EmployeeDetails } from './employee-details.ts';

const employer = { irdNumber: '35901981', payrollPackage: 'Example_Payroll_1.0' };
const filedOn = parseDate('2027-04-02');

const starter: EmployeeDetails = {
  irdNumber: '49091850',
  name: 'Aroha Example',
  firstName: 'Aroha',
  middleName: null,
  lastName: 'Example',
  bornOn: parseDate('1990-06-14'),
  startedOn: parseDate('2027-04-01'),
  endedOn: null,
  taxCodes: [parseTaxCode('M SL'), parseTaxCode('SB')],
  kiwisaver: 'auto-enrol',
  email: 'aroha@example.com',
  mobile: { country: 'NZL', number: '0215550100' },
  daytimePhone: null,
  postalAddress: null,
};

const leaver: EmployeeDetails = {
  irdNumber: null,
  name: 'Sam Example',
  firstName: 'Sam',
  middleName: 'Jo',
  lastName: 'Example',
  bornOn: null,
  startedOn: parseDate('2027-04-01'),
  endedOn: parseDate('2027-04-09'),
  taxCodes: [parseTaxCode('ND')],
  kiwisaver: null,
  email: null,
  mobile: null,
  daytimePhone: null,
  postalAddress: { country: 'NZL', street: '12 Example Street', suburb: null, city: 'Exampleville', postCode: '0000' },
};

const file = (...employees: readonly EmployeeDetails[]) => employeeDetailsFile({ employer, filedOn, employees });

test('new and departing employees are written as FILE 3.2 lays them out', () => {
  const rows = [
    'HED2,035901981,Example_Payroll_1.0,2',
    'DED,049091850,Aroha Example,,Aroha,,Example,19900614,20270401,,NE,AE,,aroha@example.com,NZL,0215550100,,,,,,,,,,,,,,,,,,,,,,,,,',
    'TED,M SL',
    'TED,SB',
    'DED,000000000,Sam Example,,Sam,Jo,Example,,20270401,20270409,,,,,,,,,,,NZL,,,,,,12 Example Street,,Exampleville,0000,,,,,,,,,,,',
    'TED,ND',
    '',
  ];
  assert.equal(file(starter, leaver), rows.join('\r\n'));
  for (const row of rows.filter((written) => written.startsWith('DED'))) assert.equal(row.split(',').length, 41);
});

test('details the file cannot hold are refused, naming the position and not the person', () => {
  for (const change of [
    { irdNumber: '49091851' },
    { irdNumber: null },
    { firstName: '' },
    { lastName: 'Example, A' },
    { endedOn: starter.startedOn },
    { endedOn: parseDate('2027-03-31') },
    { name: 'a'.repeat(256) },
    { middleName: 'a'.repeat(51) },
    { email: `${'a'.repeat(499)}@example.com` },
    { postalAddress: { ...leaver.postalAddress!, country: 'NZ' } },
    { postalAddress: { ...leaver.postalAddress!, street: 'a'.repeat(511) } },
    { postalAddress: { ...leaver.postalAddress!, suburb: 'a'.repeat(61) } },
    { postalAddress: { ...leaver.postalAddress!, city: '' } },
    { postalAddress: { ...leaver.postalAddress!, postCode: 'a'.repeat(31) } },
    { kiwisaver: null },
    { taxCodes: [] },
    { taxCodes: [parseTaxCode('SB'), parseTaxCode('SB')] },
    { taxCodes: [parseTaxCode('M'), parseTaxCode('ME')] },
    { email: null, mobile: null },
    { email: 'aroha' },
    { email: '-aroha@example.com' },
    { mobile: { country: 'NZL', number: '0'.repeat(31) } },
    { mobile: { country: 'NZ', number: '0215550100' } },
    { daytimePhone: { country: 'NZL', number: '04 555 0100' } },
  ]) {
    assert.throws(() => file(leaver, { ...starter, ...change }), {
      name: 'InvalidInput',
      message: /^Employee 2 in the list: (?!.*Aroha)/,
    });
  }
});

test('an email address of 510 characters and the last day of the layout are written', () => {
  const long = `${'a'.repeat(498)}@example.com`;
  const written = employeeDetailsFile({ employer, filedOn: parseDate('2028-03-31'), employees: [{ ...starter, email: long, mobile: { country: 'NZL', number: '0'.repeat(30) } }] });
  assert.equal(written.split(',').includes(long), true);
});

test('an empty list and a date with no layout are refused', () => {
  assert.throws(() => file(), { code: 'invalid-file-field' });
  for (const day of ['2027-03-31', '2028-04-01']) {
    assert.throws(() => employeeDetailsFile({ employer, filedOn: parseDate(day), employees: [starter] }), {
      code: 'no-file-layout-for-date',
    });
  }
});
