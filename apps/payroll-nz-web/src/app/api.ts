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
}
