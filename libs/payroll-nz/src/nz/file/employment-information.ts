import type { CalendarDate } from '../../run/dates.ts';
import { InvalidInput } from '../../run/invalid-input.ts';
import { nzd, type Money } from '../../run/money.ts';
import { parseIrdNumber } from '../ird-number.ts';
import type { CalculatedPay } from '../calc/pay-run.ts';
import { taxCodeText } from '../calc/tax-code.ts';
import { ruleOn } from '../rules/dated.ts';
import { employmentInformationLayouts } from '../rules/filing.ts';
import { payeRules, type PayFrequency } from '../rules/paye.ts';
import { cents, date, email, line, phone, text } from './fields.ts';

export type Employer = {
  readonly irdNumber: string;
  readonly contactName: string;
  readonly contactPhone: string;
  readonly contactEmail: string;
  readonly payrollPackage: string;
};

export type EmployeePay = {
  readonly irdNumber: string | null;
  readonly name: string;
  readonly startedOn: CalendarDate | null;
  readonly endedOn: CalendarDate | null;
  readonly minutesPaid: bigint | null;
  readonly pay: CalculatedPay;
};

export type EmploymentInformation = {
  readonly employer: Employer;
  readonly payDate: CalendarDate;
  readonly finalReturn: boolean;
  readonly employees: readonly EmployeePay[] | 'nil';
};

export type LineChange =
  | { readonly filed: EmployeePay; readonly corrected: EmployeePay | null }
  | { readonly filed: null; readonly corrected: EmployeePay };

export type EmploymentAmendment = {
  readonly employer: Pick<Employer, 'irdNumber' | 'contactName' | 'contactPhone'>;
  readonly payDate: CalendarDate;
  readonly changes: readonly LineChange[];
};

const payCycles: Readonly<Record<PayFrequency, string>> = { weekly: 'WK', fortnightly: 'FT', 'four-weekly': '4W', monthly: 'MT' };
const noIrdNumber = '000000000';
const blank = (count: number): readonly string[] => Array<string>(count).fill('');
const zeros = (count: number): readonly string[] => Array<string>(count).fill('0');
const nilLine: readonly string[] = [...blank(8), ...zeros(8), '', ...zeros(9)];

type Amounts = {
  readonly gross: Money;
  readonly paye: Money;
  readonly studentLoan: Money;
  readonly kiwisaver: Money;
  readonly netEmployer: Money;
  readonly esct: Money;
};

function amountsOf(pay: CalculatedPay): Amounts {
  return {
    gross: pay.gross,
    paye: pay.paye,
    studentLoan: pay.studentLoan,
    kiwisaver: pay.kiwisaverEmployee,
    netEmployer: nzd(pay.kiwisaverEmployer.minor - pay.esct.minor),
    esct: pay.esct,
  };
}

export function employmentInformationFile({ employer, payDate, finalReturn, employees }: EmploymentInformation): string {
  const { formVersion } = ruleOn(employmentInformationLayouts, payDate).value;
  const nil = employees === 'nil';
  const listed = nil ? [] : employees;
  if (!nil && listed.length === 0) {
    throw new InvalidInput('invalid-file-field', 'No employees to file: say that this is a nil return if nobody was paid.');
  }
  const details = listed.map((employee, index) => placed(`Employee ${index + 1}`, () => line(['DEI', ...detail(employee, payDate)])));
  const amounts = listed.map(({ pay }) => amountsOf(pay));
  const total = (of: keyof Amounts): Money => nzd(amounts.reduce((sum, each) => sum + each[of].minor, 0n));
  const deducted = (['paye', 'studentLoan', 'kiwisaver', 'netEmployer', 'esct'] as const).reduce(
    (sum, of) => sum + total(of).minor,
    0n,
  );
  const header = line([
    'HEI2',
    parseIrdNumber(employer.irdNumber),
    date(payDate),
    finalReturn ? 'Y' : 'N',
    nil ? 'Y' : 'N',
    '',
    text('The contact name', employer.contactName, 20),
    phone('The contact phone number', employer.contactPhone),
    email('The contact email', employer.contactEmail),
    String(listed.length),
    cents(total('gross')),
    '0',
    '0',
    cents(total('paye')),
    '0',
    '0',
    cents(total('studentLoan')),
    '0',
    '0',
    cents(total('kiwisaver')),
    cents(total('netEmployer')),
    cents(total('esct')),
    String(deducted),
    '0',
    '0',
    '0',
    text('The payroll package name', employer.payrollPackage, 80),
    formVersion,
  ]);
  return header + details.join('');
}

export function employmentAmendmentFile({ employer, payDate, changes }: EmploymentAmendment): string {
  const { formVersion } = ruleOn(employmentInformationLayouts, payDate).value;
  if (changes.length === 0) {
    throw new InvalidInput('invalid-file-field', 'There is nothing to amend: give the lines to add, change or remove.');
  }
  const header = line([
    'EIA2',
    parseIrdNumber(employer.irdNumber),
    date(payDate),
    '',
    text('The contact name', employer.contactName, 20),
    phone('The contact phone number', employer.contactPhone),
    formVersion,
  ]);
  const pairs = changes.map(({ filed, corrected }, index) => {
    const side = (tag: string, name: string, employee: EmployeePay | null): string =>
      placed(`Change ${index + 1}, ${name} line,`, () =>
        line([tag, ...(employee === null ? nilLine : detail(employee, payDate))]),
      );
    return side('DTI', 'filed', filed) + side('DAI', 'corrected', corrected);
  });
  return header + pairs.join('');
}

function placed(place: string, write: () => string): string {
  try {
    return write();
  } catch (error) {
    if (!(error instanceof InvalidInput)) throw error;
    throw new InvalidInput(error.code, `${place} in the list: ${error.message}`);
  }
}

function detail(employee: EmployeePay, payDate: CalendarDate): readonly string[] {
  const { irdNumber, pay } = employee;
  const { taxCode, frequency } = pay;
  if (pay.payDate !== payDate) {
    throw new InvalidInput('invalid-date', 'A file is for one pay date: leave out the pays made on another day.');
  }
  if (irdNumber === null && taxCode.kind !== 'no-notification') {
    throw new InvalidInput('invalid-ird-number', "Give the employee's IRD number, or work the pay out on tax code ND.");
  }
  const inPeriod = (day: CalendarDate | null): string => (day !== null && day >= pay.period.from && day <= pay.period.to ? date(day) : '');
  const amounts = amountsOf(pay);
  return [
    irdNumber === null ? noIrdNumber : parseIrdNumber(irdNumber),
    text('An employee name', employee.name, 255),
    taxCodeText(taxCode),
    inPeriod(employee.startedOn),
    inPeriod(employee.endedOn),
    date(pay.period.from),
    date(pay.period.to),
    payCycles[frequency],
    hundredthsOfHours(employee.minutesPaid),
    cents(amounts.gross),
    '0',
    '0',
    taxedAtLowestRate(pay) ? '1' : '0',
    cents(amounts.paye),
    '0',
    '0',
    '',
    cents(amounts.studentLoan),
    '0',
    '0',
    cents(amounts.kiwisaver),
    cents(amounts.netEmployer),
    cents(amounts.esct),
    '0',
    '0',
    '0',
  ];
}

function hundredthsOfHours(minutes: bigint | null): string {
  if (minutes === null) return '0';
  if (minutes < 0n) throw new InvalidInput('invalid-file-field', 'Hours paid cannot be negative.');
  return String((minutes * 100n + 30n) / 60n);
}

function taxedAtLowestRate({ payDate, extraPayRateBasisPoints }: CalculatedPay): boolean {
  return extraPayRateBasisPoints === ruleOn(payeRules, payDate).value.bands[0]!.rateBasisPoints;
}
