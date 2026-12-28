import { nzd } from '../../../../libs/payroll-nz/src/run/money.ts';
import { payslipOf } from '../../../../libs/payroll-nz/src/nz/calc/payslip.ts';
import { allowed } from '../access/permissions.ts';
import type { StoredPay, StoredRun } from '../runs/read.ts';
import { approval, changedPeople, type Viewing } from './shared.ts';

function summary(viewing: Viewing, run: StoredRun) {
  const { calculatedBy, approvedBy, grossCents, netCents, withoutHours, changed, ...stored } = run;
  const who = approval(viewing, 'pay.approve', { enteredBy: calculatedBy, approvedBy });
  return {
    ...stored,
    gross: nzd(BigInt(grossCents)),
    net: nzd(BigInt(netCents)),
    calculatedBy: who.enteredBy,
    approvedBy: who.approvedBy,
    mayApprove: who.mayApprove && !run.replaced,
    changed: changedPeople(viewing, changed),
  };
}

const people = ({ employments }: Viewing) => employments.map(({ employee, name }) => ({ employee, name }));

export function runsPage(viewing: Viewing, { runs, next }: { readonly runs: readonly StoredRun[]; readonly next: string | null }) {
  return { mayRun: allowed(viewing.viewer.role, 'pay.run'), runs: runs.map((run) => summary(viewing, run)), next, people: people(viewing) };
}

type Read = { readonly run: StoredRun; readonly pays: readonly StoredPay[]; readonly employerName: string | null; readonly idInUse: boolean };

export function runPage(viewing: Viewing, { run, pays, employerName, idInUse }: Read) {
  const byId = new Map(viewing.employments.map((employment) => [employment.id, employment]));
  const order = new Map(viewing.employments.map((employment, index) => [employment.id, index]));
  const person = (id: string) => {
    const { employee, name, role } = byId.get(id)!;
    return { employmentId: id, employee, name, role };
  };
  const inOrder = <T>(all: readonly T[], id: (one: T) => string) => [...all].sort((one, other) => order.get(id(one))! - order.get(id(other))!);
  return {
    employerName,
    people: people(viewing),
    run: summary(viewing, run),
    idInUse,
    pays: inOrder(pays, ({ employmentId }) => employmentId).map(({ employmentId, pay, alternativeDates }) => ({
      ...person(employmentId),
      payslip: payslipOf(pay),
      alternativeHolidays: alternativeDates,
      notices: pay.notices,
      withoutOvertime: pay.withoutOvertime ?? [],
    })),
    withoutHours: inOrder(run.withoutHours, (id) => id).map(person),
  };
}
