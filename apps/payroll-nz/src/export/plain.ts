import { showTime } from '../views/time.ts';
import type { Cell } from '../../../../libs/database/src/export/csv.ts';
import { readMe as describe, type PlainFile, type Row } from '../../../../libs/database/src/export/plain.ts';
import type { CalculatedPay } from '../../../../libs/payroll-nz/src/nz/calc/pay-run.ts';
import type { Money } from '../../../../libs/payroll-nz/src/run/money.ts';
import { dollars } from '../compare.ts';
import { decimalOf } from '../records/cells.ts';
import { replacedRun } from '../runs/standing.ts';
import { asPaid, type Figures } from '../runs/overpaid.ts';
import { readBack } from '../runs/stored.ts';

const text = (value: Row[string] | undefined) => (value as string | null) ?? '';
const amount = (money: Money): Cell => ({ number: dollars(money) });
const hours = (seconds: Row[string] | undefined): Cell => {
  const shown = showTime(BigInt(text(seconds)));
  return shown.includes(':') ? shown : { number: shown };
};

const shownHours = 'Hours, or hours:minutes where a decimal would not be exact.';

const latest = (table: 'hours' | 'leave') =>
  `NOT EXISTS (SELECT FROM ${table} n WHERE n.tenant_id = t.tenant_id AND n.replaces = t.id)`;

const ofEmployment = `JOIN employments m ON m.tenant_id = t.tenant_id AND m.id = t.employment_id
  JOIN employees e ON e.tenant_id = m.tenant_id AND e.id = m.employee_id`;

const who: PlainFile['columns'] = [
  ['employee', 'The code of the employee.'],
  ['name', 'Their name.'],
  ['role', 'The role of the employment.'],
];
const named = ({ code, name, role }: Row) => [text(code), text(name), text(role)];

export const plainFiles: PlainFile[] = [
  {
    name: 'plain/1-employees.csv',
    about: 'Everyone on the books of the employer.',
    columns: [
      ['employee', 'The code of the employee.'],
      ['name', 'Their name.'],
      ['born', 'Date of birth.'],
      ['IRD number ends', 'The last digits of the number. Empty when not given.'],
      ['bank account ends', 'The last digits of the account. Empty when not given.'],
    ],
    values: [],
    query: `SELECT code, name, born::text, ird_last_digits AS ird, bank_last_digits AS bank FROM employees
      WHERE tenant_id = $1 ORDER BY code`,
    row: ({ code, name, born, ird, bank }) => [text(code), text(name), text(born), text(ird), text(bank)],
  },
  {
    name: 'plain/2-employments.csv',
    about: 'Each employment of each employee, ended ones too.',
    columns: [
      ...who,
      ['start', 'The first day.'],
      ['end', 'The last day. Empty while it runs.'],
      ['end reason', 'Why it ended.'],
    ],
    values: [],
    query: `SELECT e.code, e.name, m.role, m.starts::text, m.ends::text, m.end_reason AS reason FROM employments m
      JOIN employees e ON e.tenant_id = m.tenant_id AND e.id = m.employee_id
      WHERE m.tenant_id = $1 ORDER BY e.code, m.starts, m.role`,
    row: (row) => [...named(row), text(row['starts']), text(row['ends']), text(row['reason'])],
  },
  {
    name: 'plain/3-terms.csv',
    about: 'The terms of each employment, one line from each date they were set.',
    columns: [
      ...who,
      ['from', 'The date the terms are of.'],
      ['rate', 'Dollars.'],
      ['per', 'What the rate is for: hour, day, week, fortnight, four-weeks, month or year.'],
      ['pay cycle', 'weekly, fortnightly, four-weekly or monthly.'],
      ['overtime rate', 'Dollars an hour of overtime, or empty.'],
      ['work pattern', 'The days worked, as given.'],
      ['holiday region', 'Whose anniversary day is a public holiday.'],
    ],
    values: [],
    query: `SELECT e.code, e.name, m.role, t.dated::text, t.rate_cents::text AS rate, t.rate_per AS per, t.pay_cycle AS cycle,
        t.overtime_rate_cents::text AS overtime, t.work_pattern AS pattern, t.holiday_region AS region FROM current_terms t ${ofEmployment}
      WHERE t.tenant_id = $1 ORDER BY e.code, m.role, t.dated`,
    row: (row) => [
      ...named(row),
      text(row['dated']),
      { number: dollars({ minor: BigInt(text(row['rate'])), currency: 'NZD' }) },
      text(row['per']),
      text(row['cycle']),
      row['overtime'] === null ? '' : { number: dollars({ minor: BigInt(text(row['overtime'])), currency: 'NZD' }) },
      text(row['pattern']),
      text(row['region']),
    ],
  },
  {
    name: 'plain/4-pays.csv',
    about: 'Every pay of every calculation here, unapproved and replaced ones too: choose by those columns before adding up.',
    columns: [
      ['pay date', 'The day of payment.'],
      ['period from', 'The first day of the pay period.'],
      ['period to', 'Its last day.'],
      ...who,
      ['approved', 'yes or no.'],
      ['replaced', 'yes when a later calculation of the period took its place. An approved run keeps its place until a correction is approved.'],
      ['paid on', 'The day the run was marked paid; empty when it is not marked.'],
      ['filed with Inland Revenue on', 'The day its employment information was marked filed; empty when it is not marked.'],
      ['gross', 'Dollars, before deductions.'],
      ['PAYE', 'Income tax and earners’ levy.'],
      ['student loan', 'Student loan repayment.'],
      ['KiwiSaver', 'The employee’s contribution.'],
      ['other deductions', 'All other deductions, added up.'],
      ['net', 'What the employee is paid.'],
      ['employer KiwiSaver', 'The employer’s contribution, before its tax.'],
      ['ESCT', 'The tax on the employer’s contribution.'],
      ['alternative holidays', 'Dates of public holidays worked that earned an alternative holiday, separated by spaces; usually empty.'],
    ],
    values: [],
    query: `SELECT r.pay_date::text AS date, r.period_from::text AS "from", r.period_to::text AS "to", e.code, e.name, m.role,
        CASE WHEN a.run_id IS NULL THEN 'no' ELSE 'yes' END AS approved,
        CASE WHEN ${replacedRun('r')} THEN 'yes' ELSE 'no' END AS replaced,
        (SELECT k.on_date::text FROM pay_run_marks k WHERE k.tenant_id = r.tenant_id AND k.run_id = r.id AND k.kind = 'paid' ORDER BY k.number DESC LIMIT 1) AS "paidOn",
        (SELECT k.on_date::text FROM pay_run_marks k WHERE k.tenant_id = r.tenant_id AND k.run_id = r.id AND k.kind = 'filed' ORDER BY k.number DESC LIMIT 1) AS "filedOn", t.pay::text AS pay, o.paid::text AS paid, array_to_string(t.alternative_dates, ' ') AS alternative
      FROM pay_run_pays t JOIN pay_runs r ON r.tenant_id = t.tenant_id AND r.id = t.run_id
      LEFT JOIN pay_run_approvals a ON a.tenant_id = r.tenant_id AND a.run_id = r.id
      LEFT JOIN pay_run_overpayments o ON o.tenant_id = t.tenant_id AND o.run_id = t.run_id AND o.employment_id = t.employment_id ${ofEmployment}
      WHERE t.tenant_id = $1 ORDER BY r.pay_date, r.period_from, r.calculated_at, e.code, m.role, r.id, m.id`,
    row: (row) => {
      const paid = row['paid'] ? readBack<Figures>(text(row['paid'])) : null;
      const pay = asPaid(readBack<CalculatedPay>(text(row['pay'])), paid);
      const other = pay.deductions.reduce((total, { amount }) => total + amount.minor, 0n);
      return [
        text(row['date']),
        text(row['from']),
        text(row['to']),
        ...named(row),
        text(row['approved']),
        text(row['replaced']),
        text(row['paidOn']),
        text(row['filedOn']),
        amount(pay.gross),
        amount(pay.paye),
        amount(pay.studentLoan),
        amount(pay.kiwisaverEmployee),
        amount({ minor: other, currency: 'NZD' }),
        amount(pay.net),
        amount(pay.kiwisaverEmployer),
        amount(pay.esct),
        text(row['alternative']),
      ];
    },
  },
  {
    name: 'plain/5-hours.csv',
    about: 'The hours of each day as they stand now. Earlier entries that were corrected are not listed.',
    columns: [...who, ['date', 'The day worked.'], ['ordinary', shownHours], ['overtime', shownHours], ['approved', 'yes or no.']],
    values: [],
    query: `SELECT e.code, e.name, m.role, t.worked_on::text AS date, t.ordinary_seconds::text AS ordinary,
        t.overtime_seconds::text AS overtime, CASE WHEN a.hours_id IS NULL THEN 'no' ELSE 'yes' END AS approved
      FROM hours t ${ofEmployment}
      LEFT JOIN hours_approvals a ON a.tenant_id = t.tenant_id AND a.hours_id = t.id
      WHERE t.tenant_id = $1 AND t.ordinary_seconds + t.overtime_seconds > 0 AND ${latest('hours')}
      ORDER BY t.worked_on, e.code, m.role, t.id`,
    row: (row) => [...named(row), text(row['date']), hours(row['ordinary']), hours(row['overtime']), text(row['approved'])],
  },
  {
    name: 'plain/6-leave.csv',
    about: 'The leave of each day as it stands now. It names family violence leave: take care who sees it.',
    columns: [
      ...who,
      ['date', 'The day of the leave.'],
      ['kind', 'annual, public-holiday, alternative, sick, bereavement, family-violence or unpaid.'],
      ['hours', shownHours],
      ['approved', 'yes or no.'],
    ],
    values: [],
    query: `SELECT e.code, e.name, m.role, t.taken_on::text AS date, t.kind, t.taken_seconds::text AS hours,
        CASE WHEN a.leave_id IS NULL THEN 'no' ELSE 'yes' END AS approved
      FROM leave t ${ofEmployment}
      LEFT JOIN leave_approvals a ON a.tenant_id = t.tenant_id AND a.leave_id = t.id
      WHERE t.tenant_id = $1 AND t.taken_seconds > 0 AND ${latest('leave')}
      ORDER BY t.taken_on, e.code, m.role, t.kind, t.id`,
    row: (row) => [...named(row), text(row['date']), text(row['kind']), hours(row['hours']), text(row['approved'])],
  },
  {
    name: 'plain/7-working-days.csv',
    about: 'Whether a day would otherwise have been a working day, as last confirmed. Earlier answers are not listed. A reason may tell of sensitive leave: take care who sees it.',
    columns: [
      ...who,
      ['date', 'The day.'],
      ['working day', 'yes or no.'],
      ['reason', 'Why, as written by who confirmed it.'],
      ['confirmed by', 'Their name.'],
      ['hours of the day', `The hours said to be paid for it, or empty where none were said. ${shownHours}`],
      ['average daily pay', 'yes when average daily pay was chosen for it, otherwise no.'],
      ['overtime hours of the day', `The overtime hours said to be paid for it, or empty where none were said. ${shownHours}`],
      ['rest of a part day', 'sick-day, paid or unpaid, for a day partly worked before going home sick, or empty.'],
    ],
    values: [],
    query: `SELECT e.code, e.name, m.role, t.day::text AS date, CASE WHEN t.working THEN 'yes' ELSE 'no' END AS working,
        t.pay_seconds AS length, CASE WHEN t.average_pay THEN 'yes' ELSE 'no' END AS average,
        t.overtime_seconds AS overtime, t.part_day AS part, t.reason, u.name AS "confirmedBy"
      FROM working_day_answers t ${ofEmployment}
      JOIN users u ON u.tenant_id = t.tenant_id AND u.id = t.confirmed_by
      WHERE t.tenant_id = $1
        AND NOT EXISTS (SELECT FROM working_day_answers n WHERE n.tenant_id = t.tenant_id AND n.replaces = t.id)
      ORDER BY t.day, e.code, m.role, t.id`,
    row: (row) => [...named(row), text(row['date']), text(row['working']), text(row['reason']), text(row['confirmedBy']), row['length'] === null ? '' : hours(row['length']), text(row['average']), row['overtime'] === null ? '' : hours(row['overtime']), text(row['part'] ?? '')],
  },
  {
    name: 'plain/8-holiday-pay-agreements.csv',
    about: 'The agreement that annual holidays are paid in the pay of the period (s 27(1)(a) of the Holidays Act 2003), as it stands now. Earlier records are not listed.',
    columns: [
      ...who,
      ['agreed on', 'The day of the agreement, or empty where it no longer stands.'],
      ['recorded by', 'Their name.'],
    ],
    values: [],
    query: `SELECT e.code, e.name, m.role, t.agreed_on::text AS date, u.name AS "recordedBy"
      FROM holiday_pay_agreements t ${ofEmployment}
      JOIN users u ON u.tenant_id = t.tenant_id AND u.id = t.recorded_by
      WHERE t.tenant_id = $1
        AND NOT EXISTS (SELECT FROM holiday_pay_agreements n WHERE n.tenant_id = t.tenant_id AND n.replaces = t.id)
      ORDER BY e.code, m.role, t.id`,
    row: (row) => [...named(row), row['date'] === null ? '' : text(row['date']), text(row['recordedBy'])],
  },
  {
    name: 'plain/9-left-out.csv',
    about: 'People a pay run was made without. The run holds no pay for them: nothing here says they were paid, and they are in neither what the run books nor what it gives to file with Inland Revenue.',
    columns: [
      ['pay date', 'The day the run pays.'],
      ['from', 'The first day of the period.'],
      ['to', 'The last day of the period.'],
      ...who,
      ['approved', 'Whether the run is approved: yes or no.'],
      ['replaced', 'yes when an approved correction has taken the place of the run.'],
      ['why', 'Why the run could not work their pay out, as it stood then.'],
      ['note', 'What was written when they were left out. It is not a record of a payment. What was recorded as paid for it is in the table pay_elsewhere, not here.'],
    ],
    values: [],
    query: `SELECT r.pay_date::text AS date, r.period_from::text AS "from", r.period_to::text AS "to", e.code, e.name, m.role,
        CASE WHEN a.run_id IS NULL THEN 'no' ELSE 'yes' END AS approved,
        CASE WHEN ${replacedRun('r')} THEN 'yes' ELSE 'no' END AS replaced, t.reason, t.note
      FROM pay_run_left_out t JOIN pay_runs r ON r.tenant_id = t.tenant_id AND r.id = t.run_id
      LEFT JOIN pay_run_approvals a ON a.tenant_id = r.tenant_id AND a.run_id = r.id ${ofEmployment}
      WHERE t.tenant_id = $1 ORDER BY r.pay_date, r.period_from, r.calculated_at, e.code, m.role, r.id, m.id`,
    row: (row) => [
      text(row['date']),
      text(row['from']),
      text(row['to']),
      ...named(row),
      text(row['approved']),
      text(row['replaced']),
      text(row['reason']),
      text(row['note']),
    ],
  },
];

export function readMe(): string {
  const about = [
    'Pay, hours and leave balances brought over from an earlier system are not in them.',
    'They hold pay and personal details, unencrypted: keep them from anyone who may not see those.',
  ];
  return describe(about, plainFiles);
}
