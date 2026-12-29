import type { PaymentKind } from '../../../../libs/payroll-nz/src/nz/calc/earnings.ts';
import { parseNzd } from '../../../../libs/payroll-nz/src/run/money.ts';
import type { Database } from '../../../../libs/database/src/database.ts';
import type { PayFrequency } from '../../../../libs/payroll-nz/src/nz/rules/paye.ts';
import type { Refused } from '../../../../libs/signin/src/refused.ts';
import type { Session } from '../../../../libs/signin/src/sessions.ts';
import { ApiError } from '../../../../libs/signin/src/web/errors.ts';
import type { Role } from '../access/permissions.ts';
import { periodEnd } from '../runs/assemble.ts';
import { readElsewhere, recordElsewhere, type Recording } from '../runs/elsewhere.ts';
import { markKinds, markRun, type Mark } from '../runs/marks.ts';
import type { LeaveKind } from '../runs/past.ts';
import { isAnswer, type Answered } from '../runs/overpaid.ts';
import { listRuns, readRun } from '../runs/read.ts';
import { approveRun, calculateRun, throwAwayCorrection, type Calculation, type LeftOut } from '../runs/store.ts';
import { runPage, elsewherePage, runsPage } from '../views/pay-runs.ts';
import { viewingOf } from '../views/store.ts';
import { asked, date, done, fields, flag, frequency, id } from './asked.ts';
import { json, type Route } from './routes.ts';

function list(value: unknown): readonly unknown[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new ApiError('bad_request');
  return value;
}

function leaveOutAsked(value: unknown): readonly LeftOut[] {
  return list(value).map((one) => {
    const { employment, note, paidElsewhere } = fields(one);
    const written = note === undefined || note === null ? '' : note;
    if (typeof written !== 'string' || [...written.trim()].length > 200) throw new ApiError('bad_request');
    return { employmentId: id(employment), note: written.trim() || null, ...(paidElsewhere !== undefined && { paidElsewhere: flag(paidElsewhere) }) };
  });
}

export function calculationAsked(body: unknown): Calculation {
  const asked = fields(body);
  const cycle: PayFrequency = frequency(asked['frequency']);
  const from = date(asked['from']);
  return {
    frequency: cycle,
    from,
    to: periodEnd(cycle, from),
    payDate: date(asked['payDate']),
    anniversaryDayInPeriod: flag(asked['anniversaryDayInPeriod']),
    ...(asked['replaces'] !== undefined && { replaces: id(asked['replaces']) }),
    ...(asked['leaveOut'] !== undefined && { leaveOut: leaveOutAsked(asked['leaveOut']) }),
  };
}

const paymentKinds: readonly PaymentKind[] = ['time-worked', 'paid-leave', 'other-pay', 'reimbursement', 'employer-superannuation', 'acc-weekly-compensation', 'cash-up'];
const leaveKinds: readonly LeaveKind[] = ['annual', 'alternative', 'sick', 'bereavement', 'family-violence'];
const dayKinds = ['worked', 'paid-leave'] as const;
const mostCents = 999_999_999n;

function oneOf<Kind extends string>(kinds: readonly Kind[], value: unknown): Kind {
  const known = kinds.find((one) => one === value);
  if (!known) throw new ApiError('bad_request');
  return known;
}

function cents(value: unknown): bigint {
  if (typeof value !== 'string' || !/^\d{1,7}(\.\d{2})?$/.test(value)) throw new ApiError('bad_request');
  const { minor } = parseNzd(value);
  if (minor > mostCents) throw new ApiError('bad_request');
  return minor;
}

function hundredths(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 2400) throw new ApiError('bad_request');
  return value;
}

function atMost(value: unknown, most: number): readonly Record<string, unknown>[] {
  const all = list(value);
  if (all.length > most) throw new ApiError('bad_request');
  return all.map(fields);
}

const holidayAsked = (one: Readonly<Record<string, unknown>>) => ({
  date: date(one['date']),
  worked: flag(one['worked']),
  alternativeOwed: flag(one['alternativeOwed']),
});

export function recordingAsked(body: unknown): Recording {
  const asked = fields(body);
  return {
    runId: id(asked['id']),
    employmentId: id(asked['employment']),
    replaces: asked['replaces'] === null ? null : id(asked['replaces']),
    record: asked['takeBack'] === true ? null : {
      paidOn: date(asked['paidOn']),
      lines: atMost(asked['lines'], 50).map((line) => ({
        kind: oneOf(paymentKinds, line['kind']),
        amountCents: cents(line['amount']),
        contractual: flag(line['contractual']),
        regular: flag(line['regular']),
      })),
      days: atMost(asked['days'], 62).map((day) => ({
        date: date(day['date']),
        day: oneOf(dayKinds, day['day']),
        hoursHundredths: hundredths(day['hoursHundredths']),
      })),
      leave: atMost(asked['leave'], 31).map((one) => ({ date: date(one['date']), kind: oneOf(leaveKinds, one['kind']) })),
      publicHolidays: atMost(asked['publicHolidays'], 10).map(holidayAsked),
      ...(asked['anniversaryDay'] !== undefined && {
        anniversaryDay: asked['anniversaryDay'] === null ? null : holidayAsked(fields(asked['anniversaryDay'])),
      }),
    },
  };
}

export function answersAsked(overpaid: unknown): readonly Answered[] {
  return list(overpaid).map((one) => {
    const { employment, answer } = fields(one);
    if (!isAnswer(answer)) throw new ApiError('bad_request');
    return { employmentId: id(employment), answer };
  });
}

export function markAsked(body: unknown): Mark {
  const { id: run, kind, on } = fields(body);
  const known = markKinds.find((one) => one === kind);
  if (!known) throw new ApiError('bad_request');
  return { runId: id(run), kind: known, on: on === null ? null : date(on) };
}

export function worked<Result>(result: Result | Refused): Result {
  if (typeof result === 'object' && result !== null && 'refused' in result) {
    const reasons = (result as Refused).refused.filter(({ code }) => code === 'not_worked_out' || code === 'cannot_pay' || code === 'invalid_record');
    if (reasons.length) throw new ApiError('refused', { details: reasons.map(({ code, message }) => ({ code, value: message })) });
  }
  return done(result);
}

const viewing = (database: Database, session: Session) => viewingOf(database, session, session.role as Role, ['pay.approve']);

export function payRunRoutes(database: Database): Record<string, Route> {
  return {
    'GET /api/pay-runs': {
      needs: 'pay.read',
      act: async (request, response, session) => {
        const before = asked(request, 'before');
        const listed = done(await listRuns(database, session, before === undefined ? undefined : id(before)));
        json(response, runsPage(await viewing(database, session), listed));
      },
    },
    'GET /api/pay-run': {
      needs: 'pay.read',
      act: async (request, response, session) => {
        const run = done(await readRun(database, session, id(asked(request, 'id'))));
        json(response, runPage(await viewing(database, session), run));
      },
    },
    'POST /api/pay-runs': {
      needs: 'pay.run',
      act: async (request, response, session) => {
        const { id: made } = worked(await calculateRun(database, session, calculationAsked(request.body)));
        json(response, { id: made }, 201);
      },
    },
    'POST /api/pay-runs/approvals': {
      needs: 'pay.approve',
      act: async (request, response, session) => {
        const body = fields(request.body);
        worked(await approveRun(database, session, id(body['id']), answersAsked(body['overpaid']), list(body['leftOut']).map(id), list(body['notElsewhere']).map(id), list(body['noHours']).map(id)));
        response.statusCode = 204;
        response.end();
      },
    },
    'POST /api/pay-runs/marks': {
      needs: 'pay.run',
      act: async (request, response, session) => {
        worked(await markRun(database, session, markAsked(request.body)));
        response.statusCode = 204;
        response.end();
      },
    },
    'GET /api/pay-runs/paid-elsewhere': {
      needs: 'pay.run',
      act: async (request, response, session) => {
        const read = done(await readElsewhere(database, session, id(asked(request, 'id')), id(asked(request, 'employment'))));
        json(response, elsewherePage(await viewing(database, session), read));
      },
    },
    'POST /api/pay-runs/paid-elsewhere': {
      needs: 'pay.run',
      act: async (request, response, session) => {
        const { id: made } = worked(await recordElsewhere(database, session, recordingAsked(request.body)));
        json(response, { id: made }, 201);
      },
    },
    'POST /api/pay-runs/discards': {
      needs: 'pay.run',
      act: async (request, response, session) => {
        worked(await throwAwayCorrection(database, session, id(fields(request.body)['id'])));
        response.statusCode = 204;
        response.end();
      },
    },
  };
}
