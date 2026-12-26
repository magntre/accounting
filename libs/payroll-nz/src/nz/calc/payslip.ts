import type { CalendarDate } from '../../run/dates.ts';
import type { Money } from '../../run/money.ts';
import type { CalculatedPay, LeaveKind, PaidLine } from './pay-run.ts';

const leaveNames: Readonly<Record<LeaveKind, string>> = {
  annual: 'Annual holidays',
  'public-holiday': 'Public holiday',
  alternative: 'Alternative holiday',
  sick: 'Paid leave',
  bereavement: 'Paid leave',
  'family-violence': 'Paid leave',
};

export type PayslipLine = { readonly name: string; readonly amount: Money; readonly minutes?: bigint; readonly rate?: Money; readonly asAt?: CalendarDate };

export function payslipOf(pay: CalculatedPay) {
  const { payDate, period, lines, gross, paye, studentLoan, kiwisaverEmployee, deductions, net, kiwisaverEmployer, esct } = pay;
  return {
    payDate,
    period,
    earnings: lines.map(payslipLine),
    gross,
    deductions: [
      { name: 'PAYE', amount: paye },
      { name: 'Student loan', amount: studentLoan },
      { name: 'KiwiSaver', amount: kiwisaverEmployee },
      ...deductions,
    ].filter(({ amount }) => amount.minor !== 0n),
    net,
    employer: { kiwisaver: kiwisaverEmployer, esct },
  };
}

function payslipLine(line: PaidLine): PayslipLine {
  if (line.kind === 'leave') return { name: leaveNames[line.leave], amount: line.amount, ...(line.asAt && { asAt: line.asAt }) };
  if (line.kind === 'time') return { name: line.name, minutes: line.minutes, rate: line.rate, amount: line.amount };
  if (line.kind === 'acc-weekly-compensation') return { name: 'ACC weekly compensation', amount: line.amount };
  return { name: line.name, amount: line.amount };
}
