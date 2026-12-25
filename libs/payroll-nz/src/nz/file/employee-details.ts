import { ruleOn } from '../rules/dated.ts';
import { fileLayouts } from '../rules/filing.ts';
import { taxCodeText, type TaxCode } from '../calc/tax-code.ts';
import { parseIrdNumber } from '../ird-number.ts';
import type { CalendarDate } from '../../run/dates.ts';
import { date, email, line, placed, refuse, text } from './fields.ts';

const kiwisaverCodes = {
  'auto-enrol': 'AE',
  'existing-member': 'AK',
  'opting-in': 'OK',
  'not-eligible': 'NK',
  'casual-or-temporary': 'CT',
} as const;

export type PhoneNumber = { readonly country: string; readonly number: string };

export type PostalAddress = {
  readonly country: string;
  readonly street: string;
  readonly suburb: string | null;
  readonly city: string;
  readonly postCode: string | null;
};

export type EmployeeDetails = {
  readonly irdNumber: string | null;
  readonly name: string;
  readonly firstName: string;
  readonly middleName: string | null;
  readonly lastName: string;
  readonly bornOn: CalendarDate | null;
  readonly startedOn: CalendarDate;
  readonly endedOn: CalendarDate | null;
  readonly taxCodes: readonly TaxCode[];
  readonly kiwisaver: keyof typeof kiwisaverCodes | null;
  readonly email: string | null;
  readonly mobile: PhoneNumber | null;
  readonly daytimePhone: PhoneNumber | null;
  readonly postalAddress: PostalAddress | null;
};

export type EmployeeDetailsFiling = {
  readonly employer: { readonly irdNumber: string; readonly payrollPackage: string };
  readonly filedOn: CalendarDate;
  readonly employees: readonly EmployeeDetails[];
};

const noIrdNumber = '000000000';

export function employeeDetailsFile({ employer, filedOn, employees }: EmployeeDetailsFiling): string {
  ruleOn(fileLayouts, filedOn);
  if (employees.length === 0) refuse('There is nobody to file: give the new and departing employees.');
  const header = line([
    'HED2',
    parseIrdNumber(employer.irdNumber),
    text('The payroll package', employer.payrollPackage, 80),
    String(employees.length),
  ]);
  return header + employees.map((employee, index) => placed(`Employee ${index + 1}`, () => records(employee))).join('');
}

function records(employee: EmployeeDetails): string {
  const { startedOn, endedOn, kiwisaver, postalAddress } = employee;
  if (endedOn !== null && endedOn <= startedOn) refuse('The finish date must be after the start date.');
  if (endedOn === null && kiwisaver === null) refuse('A new employee needs a KiwiSaver status.');
  if (employee.email === null && employee.mobile === null && employee.daytimePhone === null && postalAddress === null) {
    refuse('Give an email address, a phone number or a postal address.');
  }
  const codes = taxCodeFields(employee);
  const details = line([
    'DED',
    employee.irdNumber === null ? noIrdNumber : parseIrdNumber(employee.irdNumber),
    text('The employee name', employee.name, 255),
    '',
    text('The first name', employee.firstName, 50),
    employee.middleName === null ? '' : text('The middle name', employee.middleName, 50),
    text('The last name', employee.lastName, 50),
    employee.bornOn === null ? '' : date(employee.bornOn),
    date(startedOn),
    endedOn === null ? '' : date(endedOn),
    ...(kiwisaver === null ? ['', ''] : ['NE', kiwisaverCodes[kiwisaver]]),
    '',
    employee.email === null ? '' : email('The email address', employee.email, 510),
    ...phoneFields('The mobile number', employee.mobile),
    ...phoneFields('The daytime number', employee.daytimePhone),
    ...addressFields(postalAddress),
    ...Array<string>(11).fill(''),
  ]);
  return details + codes.map((code) => line(['TED', code])).join('');
}

function taxCodeFields({ irdNumber, taxCodes }: EmployeeDetails): readonly string[] {
  const codes = taxCodes.map(taxCodeText);
  if (codes.length === 0) refuse('Give at least one tax code.');
  if (new Set(codes).size < codes.length) refuse('A tax code is given twice.');
  if (taxCodes.filter(({ kind }) => kind === 'main').length > 1) refuse('Only one main income tax code, M or ME, can be given.');
  if (irdNumber === null && codes.some((code) => code !== 'ND')) refuse('With no IRD number the only tax code is ND.');
  return codes;
}

function country(label: string, value: string): string {
  if (!/^[A-Z]{3}$/.test(value)) refuse(`${label} needs a three-letter country code, such as NZL.`);
  return value;
}

function phoneFields(label: string, phone: PhoneNumber | null): readonly string[] {
  if (phone === null) return ['', '', ''];
  if (!/^[0-9]{1,30}$/.test(phone.number)) refuse(`${label} must be up to 30 digits, with no spaces.`);
  return [country(label, phone.country), phone.number, ''];
}

function addressFields(address: PostalAddress | null): readonly string[] {
  if (address === null) return Array<string>(10).fill('');
  const optional = (label: string, value: string | null, longest: number): string => (value === null ? '' : text(label, value, longest));
  return [
    country('The postal address', address.country),
    '',
    '',
    '',
    '',
    '',
    text('The street address', address.street, 510),
    optional('The suburb', address.suburb, 60),
    text('The city', address.city, 100),
    optional('The post code', address.postCode, 30),
  ];
}
