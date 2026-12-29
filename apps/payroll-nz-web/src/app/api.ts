import type { Entry, Week } from './hours/hours.ts';
import type { Entry as Leave, Period } from './leave/leave.ts';
import type { End, NewPerson, TouchedRun, NewRole, People, Person } from './people/people.ts';
import type { Answer, Asked, Found } from './working-day/working-day.ts';
import type { Recording, TakingBack, ToRecord } from './runs/paid.ts';
import type { Calculation, MarkKind, OverpaymentAnswer, Run, Runs } from './runs/runs.ts';
import type { SessionView } from '../../../payroll-nz/src/views/session.ts';
import { badAnswer, Api as BrowserApi } from '../../../../libs/web/src/api.ts';
import { signInRoutes } from '../../../../libs/web/src/routes.ts';

export { ApiError } from '../../../../libs/web/src/api.ts';

export type Session = SessionView;

export class Api extends BrowserApi {
  async session(): Promise<Session> {
    const body = (await this.call('GET', `/${signInRoutes.session}`)) as Partial<Session> | undefined;
    if (typeof body?.user?.name !== 'string' || !Array.isArray(body.permissions) || typeof body.timeZone !== 'string') throw badAnswer();
    return body as Session;
  }

  async hours(day?: string): Promise<Week> {
    const query = day === undefined ? '' : `?${new URLSearchParams({ day })}`;
    const body = (await this.call('GET', `/api/hours${query}`)) as Partial<Week> | undefined;
    if (typeof body?.from !== 'string' || !Array.isArray(body.days) || !Array.isArray(body.rows) || !Array.isArray(body.mayApprove)) throw badAnswer();
    return body as Week;
  }

  async enterHours(entry: Entry): Promise<void> {
    await this.post('/api/hours', entry);
  }

  async approveHours(ids: readonly string[]): Promise<void> {
    await this.post('/api/hours/approvals', { ids });
  }

  async leave(day?: string): Promise<Period> {
    const query = day === undefined ? '' : `?${new URLSearchParams({ day })}`;
    const body = (await this.call('GET', `/api/leave${query}`)) as Partial<Period> | undefined;
    if (typeof body?.from !== 'string' || typeof body.to !== 'string' || !Array.isArray(body.entries) || !Array.isArray(body.mayApprove)) throw badAnswer();
    return body as Period;
  }

  async enterLeave(entry: Leave): Promise<void> {
    await this.post('/api/leave', entry);
  }

  async approveLeave(ids: readonly string[]): Promise<void> {
    await this.post('/api/leave/approvals', { ids });
  }

  async workingDay({ employmentId, date }: Asked): Promise<Found> {
    const query = new URLSearchParams({ employment: employmentId, day: date });
    const body = (await this.call('GET', `/api/working-day?${query}`)) as Partial<Found> | undefined;
    if (typeof body?.proposal?.from !== 'string' || body.answer === undefined) throw badAnswer();
    return body as Found;
  }

  async answerWorkingDay(answer: Answer): Promise<void> {
    await this.post('/api/working-days', answer);
  }

  async people(): Promise<People> {
    const body = (await this.call('GET', '/api/people')) as Partial<People> | undefined;
    if (!Array.isArray(body?.people)) throw badAnswer();
    return body as People;
  }

  async person(code: string): Promise<Person> {
    const body = (await this.call('GET', `/api/people/person?${new URLSearchParams({ code })}`)) as Partial<Person> | undefined;
    if (typeof body?.code !== 'string' || !Array.isArray(body.employments) || !Array.isArray(body.missing)) throw badAnswer();
    return body as Person;
  }

  async addPerson(person: NewPerson): Promise<void> {
    await this.post('/api/people', person);
  }

  async addEmployment(role: NewRole): Promise<void> {
    await this.post('/api/people/employments', role);
  }

  async touchedByBirth(code: string, born: string): Promise<readonly TouchedRun[]> {
    const body = (await this.call('POST', '/api/people/born', { code, born })) as { runs?: TouchedRun[] } | undefined;
    if (!Array.isArray(body?.runs)) throw badAnswer();
    return body.runs;
  }

  async changePerson(person: NewPerson & { seen?: readonly string[] }): Promise<void> {
    await this.post('/api/people/changes', person);
  }

  async recordEnd(end: End): Promise<void> {
    await this.post('/api/people/ends', end);
  }

  async runs(before?: string): Promise<Runs> {
    const query = before === undefined ? '' : `?${new URLSearchParams({ before })}`;
    const body = (await this.call('GET', `/api/pay-runs${query}`)) as Partial<Runs> | undefined;
    if (!Array.isArray(body?.runs)) throw badAnswer();
    return body as Runs;
  }

  async run(id: string): Promise<Run> {
    const body = (await this.call('GET', `/api/pay-run?${new URLSearchParams({ id })}`)) as Partial<Run> | undefined;
    if (typeof body?.run?.id !== 'string' || !Array.isArray(body.pays) || !Array.isArray(body.withoutHours)) throw badAnswer();
    return body as Run;
  }

  async calculate(asked: Calculation): Promise<string> {
    const body = (await this.post('/api/pay-runs', asked)) as { id?: unknown } | undefined;
    if (typeof body?.id !== 'string') throw badAnswer();
    return body.id;
  }

  async approveRun(id: string, overpaid: readonly { employment: string; answer: OverpaymentAnswer }[], leftOut: readonly string[] = [], notElsewhere: readonly string[] = [], noHours: readonly string[] = []): Promise<void> {
    await this.post('/api/pay-runs/approvals', { id, overpaid, ...(leftOut.length && { leftOut }), ...(notElsewhere.length && { notElsewhere }), ...(noHours.length && { noHours }) });
  }

  async markRun(id: string, kind: MarkKind, on: string | null): Promise<void> {
    await this.post('/api/pay-runs/marks', { id, kind, on });
  }

  async paidElsewhere(run: string, employment: string): Promise<ToRecord> {
    const body = (await this.call('GET', `/api/pay-runs/paid-elsewhere?${new URLSearchParams({ id: run, employment })}`)) as Partial<ToRecord> | undefined;
    if (typeof body?.from !== 'string' || typeof body.to !== 'string' || !Array.isArray(body.holidays) || !Array.isArray(body.onRecord)) throw badAnswer();
    return body as ToRecord;
  }

  async recordElsewhere(recording: Recording | TakingBack): Promise<void> {
    await this.post('/api/pay-runs/paid-elsewhere', recording);
  }

  async throwAwayRun(id: string): Promise<void> {
    await this.post('/api/pay-runs/discards', { id });
  }
}
