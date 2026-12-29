import type { Database } from '../../../../libs/database/src/database.ts';
import type { Session } from '../../../../libs/signin/src/sessions.ts';
import { ApiError } from '../../../../libs/signin/src/web/errors.ts';
import { importEmployees } from '../employees/store.ts';
import { importEmployments, paidAfter } from '../employments/store.ts';
import { employeeColumns } from '../employees/file.ts';
import { employmentColumns } from '../employments/file.ts';
import { readPeople } from '../people/read.ts';
import { csvLine } from '../records/cells.ts';
import { todayFor } from '../records/import.ts';
import { peoplePage, personPage } from '../views/people.ts';
import { asked, fields, text } from './asked.ts';
import { json, type Route } from './routes.ts';

const file = (columns: readonly string[], values: readonly (string | null)[]) => `${columns.join()}\n${csvLine(values)}`;

export function refusalsOf(refused: readonly string[]) {
  return refused.map((line) => {
    const [, column, code] = /, ([a-z_]+): (.*)$/s.exec(line) ?? [];
    return column && code ? { column, code } : { code: line };
  });
}

function saved<Result extends object>(result: Result): Exclude<Result, { refused: readonly string[] }> {
  if ('refused' in result) throw new ApiError('refused', { details: refusalsOf(result.refused as string[]) });
  return result as Exclude<Result, { refused: readonly string[] }>;
}

function heldAsked(value: unknown): (string | null)[] {
  const { state, lastDigits, reference } = fields(value);
  const given = (one: unknown) => (one === null || one === undefined ? null : text(one));
  return [text(state), given(lastDigits), given(reference)];
}

export function personAsked(body: unknown): string {
  const { code, name, born, ird, bank } = fields(body);
  return file(employeeColumns, [text(code), text(name), text(born), ...heldAsked(ird), ...heldAsked(bank)]);
}

export function employmentAsked(body: unknown): string {
  const { code, role, start, end, endReason } = fields(body);
  const ends = end === null || end === undefined ? null : text(end);
  return file(employmentColumns, [text(code), text(role), text(start), ends, ends === null ? null : text(endReason), null, null]);
}

async function endAsked(database: Database, { tenant }: Session, body: unknown): Promise<string> {
  const { code, role, start, end, endReason } = fields(body);
  const [who, what, from] = [text(code), text(role).trim(), text(start)];
  const { employments } = await readPeople(database, tenant);
  const known = employments.find((one) => one.employee === who && one.role === what && one.starts === from);
  if (!known) throw new ApiError('not_found');
  const earlier = employments.find(({ id }) => id === known.continuesId);
  const ends = end === null ? null : text(end);
  return file(employmentColumns, [who, what, from, ends, ends === null ? null : text(endReason), earlier?.role ?? null, earlier?.starts ?? null]);
}

export function peopleRoutes(database: Database): Record<string, Route> {
  return {
    'GET /api/people': {
      needs: 'employees.read',
      act: async (_request, response, { tenant }) => json(response, peoplePage(await readPeople(database, tenant))),
    },
    'GET /api/people/person': {
      needs: 'people.manage',
      act: async (request, response, { tenant }) => {
        const today = await database.withTenant(tenant, (client) => todayFor(client, tenant));
        const person = personPage(await readPeople(database, tenant), text(asked(request, 'code')), today!);
        if (!person) throw new ApiError('not_found');
        json(response, person);
      },
    },
    'POST /api/people': {
      needs: 'people.manage',
      act: async (request, response, { tenant, name }) => {
        saved(await importEmployees(database, tenant, name, personAsked(request.body), { expect: 'new' }));
        response.statusCode = 201;
        response.end();
      },
    },
    'POST /api/people/changes': {
      needs: 'people.manage',
      act: async (request, response, { tenant, name }) => {
        saved(await importEmployees(database, tenant, name, personAsked(request.body), { expect: 'known', correct: true }));
        response.statusCode = 204;
        response.end();
      },
    },
    'POST /api/people/employments': {
      needs: 'people.manage',
      act: async (request, response, { tenant, name }) => {
        saved(await importEmployments(database, tenant, name, employmentAsked(request.body), { expect: 'new' }));
        response.statusCode = 201;
        response.end();
      },
    },
    'POST /api/people/ends': {
      needs: 'people.manage',
      act: async (request, response, session) => {
        const csv = await endAsked(database, session, request.body);
        saved(await importEmployments(database, session.tenant, session.name, csv, { expect: 'known', correct: true }));
        const { code, role, start, end } = fields(request.body);
        const paid = end === null ? [] : await paidAfter(database, session.tenant, text(code), text(role).trim(), text(start), text(end));
        json(response, { paidAfter: paid });
      },
    },
  };
}
