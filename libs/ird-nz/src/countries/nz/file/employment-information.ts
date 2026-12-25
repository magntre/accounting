import type { CalendarDate } from '../../../../../nz-values/src/dates.ts';
import { InvalidInput } from '../../../../../nz-values/src/invalid-input.ts';
import { nzd, type Money } from '../../../../../nz-values/src/money.ts';
import { parseIrdNumber } from '../ird-number.ts';
import { formVersionOn } from '../rules/filing.ts';
import { cents, date, email, line, phone, placed, text } from './fields.ts';
import { taxCode } from './tax-code.ts';

export type Employer = {
  readonly irdNumber: string;
  readonly contactName: string;
  readonly contactPhone: string;
  readonly contactEmail: string;
  readonly payrollPackage: string;
};

export type PayCycle = 'weekly' | 'fortnightly' | 'four-weekly' | 'monthly';

export type PayLine = {
  readonly irdNumber: string | null;
  readonly name: string;
  readonly startedOn: CalendarDate | null;
  readonly endedOn: CalendarDate | null;
  readonly periodFrom: CalendarDate;
  readonly periodTo: CalendarDate;
  readonly payCycle: PayCycle;
  readonly minutesPaid: bigint | null;
  readonly taxCode: string;
  readonly oneOffTaxedAtLowestRate: boolean;
  readonly gross: Money;
  readonly taxWithheld: Money;
  readonly loanRepayment: Money;
  readonly employeeContribution: Money;
  readonly employerContribution: Money;
  readonly taxOnEmployerContribution: Money;
};

export type EmploymentInformation = {
  readonly employer: Employer;
  readonly payDate: CalendarDate;
  readonly finalReturn: boolean;
  readonly lines: readonly PayLine[] | 'nil';
};

export type LineChange =
  | { readonly filed: PayLine; readonly corrected: PayLine | null }
  | { readonly filed: null; readonly corrected: PayLine };

export type EmploymentAmendment = {
  readonly employer: Pick<Employer, 'irdNumber' | 'contactName' | 'contactPhone'>;
  readonly payDate: CalendarDate;
  readonly changes: readonly LineChange[];
};

const payCycles: Readonly<Record<PayCycle, string>> = { weekly: 'WK', fortnightly: 'FT', 'four-weekly': '4W', monthly: 'MT' };
const noIrdNumber = '000000000';
const blank = (count: number): readonly string[] => Array<string>(count).fill('');
const zeros = (count: number): readonly string[] => Array<string>(count).fill('0');
const nilLine: readonly string[] = [...blank(8), ...zeros(8), '', ...zeros(9)];

type Amounts = {
  readonly gross: Money;
  readonly taxWithheld: Money;
  readonly loanRepayment: Money;
  readonly employeeContribution: Money;
  readonly netEmployer: Money;
  readonly taxOnEmployerContribution: Money;
};

function amountsOf(pay: PayLine): Amounts {
  const { gross, taxWithheld, loanRepayment, employeeContribution, employerContribution, taxOnEmployerContribution } = pay;
  const given = [gross, taxWithheld, loanRepayment, employeeContribution, employerContribution, taxOnEmployerContribution];
  if (given.some(({ minor }) => minor < 0n)) throw new InvalidInput('invalid-amount', 'No amount in the file can be below zero.');
  if (taxOnEmployerContribution.minor > employerContribution.minor) {
    throw new InvalidInput('invalid-amount', 'The tax on the employer contribution cannot be more than the contribution.');
  }
  return {
    gross,
    taxWithheld,
    loanRepayment,
    employeeContribution,
    netEmployer: nzd(employerContribution.minor - taxOnEmployerContribution.minor),
    taxOnEmployerContribution,
  };
}

export function employmentInformationFile({ employer, payDate, finalReturn, lines }: EmploymentInformation): string {
  const formVersion = formVersionOn(payDate);
  const nil = lines === 'nil';
  const listed = nil ? [] : lines;
  if (!nil && listed.length === 0) {
    throw new InvalidInput('invalid-file-field', 'No employees to file: say that this is a nil return if nobody was paid.');
  }
  const details = listed.map((pay, index) => placed(`Employee ${index + 1}`, () => line(['DEI', ...detail(pay)])));
  const amounts = listed.map(amountsOf);
  const total = (of: keyof Amounts): Money => nzd(amounts.reduce((sum, each) => sum + each[of].minor, 0n));
  const deducted = (['taxWithheld', 'loanRepayment', 'employeeContribution', 'netEmployer', 'taxOnEmployerContribution'] as const).reduce(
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
    cents(total('taxWithheld')),
    '0',
    '0',
    cents(total('loanRepayment')),
    '0',
    '0',
    cents(total('employeeContribution')),
    cents(total('netEmployer')),
    cents(total('taxOnEmployerContribution')),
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
  const formVersion = formVersionOn(payDate);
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
    const side = (tag: string, name: string, pay: PayLine | null): string =>
      placed(`Change ${index + 1}, ${name} line,`, () => line([tag, ...(pay === null ? nilLine : detail(pay))]));
    return side('DTI', 'filed', filed) + side('DAI', 'corrected', corrected);
  });
  return header + pairs.join('');
}

function detail(pay: PayLine): readonly string[] {
  const { irdNumber, periodFrom, periodTo } = pay;
  const code = taxCode(pay.taxCode);
  if (irdNumber === null && code !== 'ND') {
    throw new InvalidInput('invalid-ird-number', "Give the employee's IRD number, or work the pay out on tax code ND.");
  }
  if (periodFrom > periodTo) throw new InvalidInput('invalid-date', 'The pay period ends before it starts.');
  const inPeriod = (day: CalendarDate | null): string => (day !== null && day >= periodFrom && day <= periodTo ? date(day) : '');
  const amounts = amountsOf(pay);
  return [
    irdNumber === null ? noIrdNumber : parseIrdNumber(irdNumber),
    text('An employee name', pay.name, 255),
    code,
    inPeriod(pay.startedOn),
    inPeriod(pay.endedOn),
    date(periodFrom),
    date(periodTo),
    payCycles[pay.payCycle],
    hundredthsOfHours(pay.minutesPaid),
    cents(amounts.gross),
    '0',
    '0',
    pay.oneOffTaxedAtLowestRate ? '1' : '0',
    cents(amounts.taxWithheld),
    '0',
    '0',
    '',
    cents(amounts.loanRepayment),
    '0',
    '0',
    cents(amounts.employeeContribution),
    cents(amounts.netEmployer),
    cents(amounts.taxOnEmployerContribution),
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
