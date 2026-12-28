import type { Database } from '../../../../libs/database/src/database.ts';
import type { PayFrequency } from '../../../../libs/payroll-nz/src/nz/rules/paye.ts';
import type { Refused } from '../../../../libs/signin/src/refused.ts';
import type { Session } from '../../../../libs/signin/src/sessions.ts';
import { ApiError } from '../../../../libs/signin/src/web/errors.ts';
import type { Role } from '../access/permissions.ts';
import { periodEnd } from '../runs/assemble.ts';
import { markKinds, markRun, type Mark } from '../runs/marks.ts';
import { isAnswer, type Answered } from '../runs/overpaid.ts';
import { listRuns, readRun } from '../runs/read.ts';
import { approveRun, calculateRun, throwAwayCorrection, type Calculation, type LeftOut } from '../runs/store.ts';
import { runPage, runsPage } from '../views/pay-runs.ts';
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
    const reasons = (result as Refused).refused.filter(({ code }) => code === 'not_worked_out' || code === 'cannot_pay');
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
        worked(await approveRun(database, session, id(body['id']), answersAsked(body['overpaid']), list(body['leftOut']).map(id), list(body['notElsewhere']).map(id)));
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
