import { nzd } from '../../../../libs/payroll-nz/src/run/money.ts';
import type { Unworked } from '../runs/unworked.ts';
import { paidElsewhereReason, takenBackReason } from '../runs/standing.ts';
import { payslipOf } from '../../../../libs/payroll-nz/src/nz/calc/payslip.ts';
import { allowed } from '../access/permissions.ts';
import type { ToRecord } from '../runs/elsewhere.ts';
import { overpaidBy, type Overpayment, type OverpaymentAnswer } from '../runs/overpaid.ts';
import type { Earlier, MarkKind, Marks } from '../runs/marks.ts';
import type { StoredPay, StoredRun } from '../runs/read.ts';
import { approval, changedPeople, type Viewing } from './shared.ts';

export type { MarkKind };

function summary(viewing: Viewing, run: StoredRun) {
  const { calculatedBy, approvedBy, grossCents, netCents, withoutHours, leftOut, takenIn, changed, ...stored } = run;
  const who = approval(viewing, 'pay.approve', { enteredBy: calculatedBy, approvedBy });
  return {
    ...stored,
    gross: nzd(BigInt(grossCents)),
    net: nzd(BigInt(netCents)),
    calculatedBy: who.enteredBy,
    approvedBy: who.approvedBy,
    mayApprove: who.mayApprove && !run.replaced,
    changed: changedPeople(viewing, changed),
    leftOut: viewing.employments.flatMap(({ id, employee, name, role }) =>
      leftOut
        .filter((one) => one.employmentId === id)
        .map((one) => ({ ...one, employee, name, role, paidElsewhere: one.reason === paidElsewhereReason, takenBack: one.reason === takenBackReason })),
    ),
  };
}

const people = ({ employments }: Viewing) => employments.map(({ id, employee, name, role }) => ({ employmentId: id, employee, name, role }));

export function runsPage(viewing: Viewing, { runs, next }: { readonly runs: readonly StoredRun[]; readonly next: string | null }) {
  return { mayRun: allowed(viewing.viewer.role, 'pay.run'), runs: runs.map((run) => summary(viewing, run)), next, people: people(viewing) };
}

type AfterLastDay = { readonly employmentId: string; readonly lastDay: string };

type Read = {
  readonly run: StoredRun;
  readonly pays: readonly StoredPay[];
  readonly corrected: readonly StoredPay[];
  readonly unworked: readonly Unworked[];
  readonly overpayments: readonly Overpayment[];
  readonly afterLastDay: readonly AfterLastDay[];
  readonly bornChanged: readonly string[];
  readonly employerName: string | null;
  readonly idInUse: boolean;
  readonly notYetBooked: boolean;
  readonly marks: Marks;
  readonly earlier: Earlier;
};

const compared = ({ pay }: StoredPay) => ({
  gross: pay.gross.minor,
  paye: pay.paye.minor,
  kiwisaver: pay.kiwisaverEmployee.minor,
  other: pay.deductions.reduce((total, { amount }) => total + amount.minor, pay.studentLoan.minor),
  net: pay.net.minor,
});

function differences(pays: readonly StoredPay[], corrected: readonly StoredPay[]) {
  const before = new Map(corrected.map((one) => [one.employmentId, compared(one)]));
  return pays.flatMap((one) => {
    const now = compared(one);
    const was = before.get(one.employmentId);
    const by = (field: keyof typeof now) => nzd(now[field] - (was?.[field] ?? 0n));
    const changed = (Object.keys(now) as (keyof typeof now)[]).some((field) => by(field).minor !== 0n);
    return changed
      ? [{ employmentId: one.employmentId, gross: by('gross'), paye: by('paye'), kiwisaver: by('kiwisaver'), other: by('other'), net: by('net') }]
      : [];
  });
}

export function runPage(viewing: Viewing, { run, pays, unworked, corrected, overpayments, afterLastDay, bornChanged, employerName, idInUse, notYetBooked, marks, earlier }: Read) {
  const byId = new Map(viewing.employments.map((employment) => [employment.id, employment]));
  const order = new Map(viewing.employments.map((employment, index) => [employment.id, index]));
  const person = (id: string) => {
    const { employee, name, role } = byId.get(id)!;
    return { employmentId: id, employee, name, role };
  };
  const inOrder = <T>(all: readonly T[], id: (one: T) => string) => [...all].sort((one, other) => order.get(id(one))! - order.get(id(other))!);
  const asked = run.approvedBy === null ? [...overpaidBy(pays, corrected)] : [];
  const overpaid = asked.map(([employmentId, { overCents }]) => ({ employmentId, answer: null, overCents }));
  return {
    employerName,
    people: people(viewing),
    run: summary(viewing, run),
    idInUse,
    notYetBooked,
    marks,
    earlier,
    today: viewing.today,
    mayRecord: allowed(viewing.viewer.role, 'pay.run'),
    pays: inOrder(pays, ({ employmentId }) => employmentId).map(({ employmentId, pay, alternativeDates }) => ({
      ...person(employmentId),
      payslip: payslipOf(pay),
      alternativeHolidays: alternativeDates,
      notices: pay.notices,
      withoutOvertime: pay.withoutOvertime ?? [],
    })),
    withoutHours: inOrder(run.withoutHours, (id) => id).map(person),
    unworked: inOrder(unworked, ({ employmentId }) => employmentId).map(({ employmentId, ...found }) => ({ ...person(employmentId), ...found })),
    takenIn: inOrder(run.takenIn, (id) => id).map(person),
    afterLastDay: inOrder(afterLastDay, ({ employmentId }) => employmentId).map(({ employmentId, ...ended }) => ({ ...person(employmentId), ...ended })),
    bornChanged: inOrder(bornChanged, (id) => id).map(person),
    differences:
      run.corrects === null
        ? null
        : inOrder(differences(pays, corrected), ({ employmentId }) => employmentId).map(({ employmentId, ...amounts }) => ({ ...person(employmentId), ...amounts })),
    overpaid: inOrder<{ employmentId: string; answer: OverpaymentAnswer | null; overCents: bigint }>(
      [...overpaid, ...overpayments],
      ({ employmentId }) => employmentId,
    ).map(({ employmentId, answer, overCents }) => ({ ...person(employmentId), answer, over: nzd(overCents) })),
  };
}

export function elsewherePage(viewing: Viewing, { employmentId, current, ...read }: ToRecord) {
  const { name, role } = viewing.employments.find(({ id }) => id === employmentId)!;
  return {
    ...read,
    employmentId,
    name,
    role,
    current: current && {
      id: current.id,
      record: current.record && { ...current.record, lines: current.record.lines.map(({ amountCents, ...line }) => ({ ...line, amount: nzd(amountCents) })) },
    },
  };
}
