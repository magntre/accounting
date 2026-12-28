import type { Database } from '../../../../libs/database/src/database.ts';
import type { Session } from '../../../../libs/signin/src/sessions.ts';
import type { Permission, Role } from '../access/permissions.ts';
import { holidayPayAgreement, recordHolidayPayAgreement } from '../holiday-pay-agreements/store.ts';
import { approveHours, enterHours, listHours } from '../hours/store.ts';
import type { Kind } from '../leave-days/rules.ts';
import { approveLeave, enterLeave, listLeave } from '../leave-days/store.ts';
import { changedRuns } from '../runs/read.ts';
import { hoursPage, weekShown } from '../views/hours.ts';
import { leavePage, periodShown } from '../views/leave.ts';
import { viewingOf } from '../views/store.ts';
import { answerWorkingDay, workingDay } from '../working-days/store.ts';
import { asked, date, dayAsked, done, fields, flag, hundredths, id, ids, text } from './asked.ts';
import { json, type Request, type Route } from './routes.ts';

const day = (body: Record<string, unknown>) => ({
  employmentId: id(body['employmentId']),
  date: date(body['date']),
  ...(body['replaces'] !== undefined && { replaces: id(body['replaces']) }),
});

async function shown(database: Database, request: Request, session: Session, approving: Permission) {
  const viewing = await viewingOf(database, session, session.role as Role, [approving]);
  return { ...viewing, day: dayAsked(request) ?? viewing.today };
}

export function dayRoutes(database: Database): Record<string, Route> {
  return {
    'GET /api/hours': {
      needs: 'hours.read',
      act: async (request, response, session) => {
        const viewing = await shown(database, request, session, 'hours.approve');
        const records = done(await listHours(database, session, weekShown(viewing.day)));
        const runs = await changedRuns(database, session, weekShown(viewing.day));
        json(response, hoursPage({ ...viewing, records, runs }));
      },
    },
    'POST /api/hours': {
      needs: 'hours.enter',
      act: async (request, response, session) => {
        const body = fields(request.body);
        const entry = {
          ...day(body),
          ordinaryHundredths: hundredths(body['ordinaryHundredths']),
          overtimeHundredths: hundredths(body['overtimeHundredths']),
        };
        json(response, done(await enterHours(database, session, entry)), 201);
      },
    },
    'POST /api/hours/approvals': {
      needs: 'hours.approve',
      act: async (request, response, session) => {
        done(await approveHours(database, session, ids(fields(request.body)['ids'])));
        response.statusCode = 204;
        response.end();
      },
    },
    'GET /api/leave': {
      needs: 'leave.read',
      act: async (request, response, session) => {
        const viewing = await shown(database, request, session, 'leave.approve');
        const records = done(await listLeave(database, session, periodShown(viewing.day)));
        const runs = await changedRuns(database, session, periodShown(viewing.day));
        json(response, leavePage({ ...viewing, records, runs }));
      },
    },
    'POST /api/leave': {
      needs: 'leave.enter',
      act: async (request, response, session) => {
        const body = fields(request.body);
        const entry = { ...day(body), kind: text(body['kind']) as Kind, hoursHundredths: hundredths(body['hoursHundredths']) };
        json(response, done(await enterLeave(database, session, entry)), 201);
      },
    },
    'POST /api/leave/approvals': {
      needs: 'leave.approve',
      act: async (request, response, session) => {
        done(await approveLeave(database, session, ids(fields(request.body)['ids'])));
        response.statusCode = 204;
        response.end();
      },
    },
    'GET /api/holiday-pay-agreement': {
      needs: 'pay.read',
      act: async (request, response, session) => {
        json(response, done(await holidayPayAgreement(database, session, id(asked(request, 'employment')))));
      },
    },
    'POST /api/holiday-pay-agreements': {
      needs: 'pay.approve',
      act: async (request, response, session) => {
        const body = fields(request.body);
        const change = {
          employmentId: id(body['employmentId']),
          agreedOn: body['agreedOn'] === null ? null : date(body['agreedOn']),
          ...(body['replaces'] !== undefined && { replaces: id(body['replaces']) }),
        };
        json(response, done(await recordHolidayPayAgreement(database, session, change)), 201);
      },
    },
    'GET /api/working-day': {
      needs: 'leave.approve',
      act: async (request, response, session) => {
        const of = { employmentId: id(asked(request, 'employment')), date: date(asked(request, 'day')) };
        json(response, done(await workingDay(database, session, of)));
      },
    },
    'POST /api/working-days': {
      needs: 'leave.approve',
      act: async (request, response, session) => {
        const body = fields(request.body);
        const answer = {
          ...day(body),
          working: flag(body['working']),
          reason: text(body['reason']),
          ...(body['payHundredths'] !== undefined && { payHundredths: hundredths(body['payHundredths']) }),
          ...(body['averagePay'] !== undefined && { averagePay: flag(body['averagePay']) }),
          ...(body['overtimeHundredths'] !== undefined && { overtimeHundredths: hundredths(body['overtimeHundredths']) }),
          ...(body['partDay'] !== undefined && { partDay: text(body['partDay']) }),
        };
        json(response, done(await answerWorkingDay(database, session, answer)), 201);
      },
    },
  };
}
