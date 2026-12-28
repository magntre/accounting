import type { SessionView } from '../../../../libs/api/src/routes.ts';
import { signInRoutes } from '../../../../libs/web/src/routes.ts';
import { badAnswer, Api as BrowserApi } from '../../../../libs/web/src/api.ts';

export { ApiError, type Provider, type Send } from '../../../../libs/web/src/api.ts';

export type Session = Pick<SessionView, 'user' | 'businessName' | 'currency' | 'decimals' | 'timeZone'> & Partial<Pick<SessionView, 'permissions' | 'finalThrough' | 'country'>>;

export const unanswered = ({ status }: { readonly status: number }) => status === 0 || status >= 500;

const attaching = 360_000;

export class Api extends BrowserApi {
  async session(): Promise<Session> {
    const body = (await this.call('GET', `/${signInRoutes.session}`)) as Partial<Session> | undefined;
    if (typeof body?.user?.name !== 'string' || !Array.isArray(body.permissions ?? []) || ![0, 1, 2, 3, 4].includes(body.decimals as number) || typeof body.timeZone !== 'string' || typeof body.currency !== 'string') throw badAnswer();
    return body as Session;
  }

  delete(path: string): Promise<unknown> {
    return this.call('DELETE', path);
  }

  postCsv(path: string, file: Blob): Promise<unknown> {
    return this.call('POST', path, file);
  }

  postFile(path: string, file: File, nameHeader: string): Promise<unknown> {
    return this.call('POST', path, file, { 'Content-Type': file.type, [nameHeader]: encodeURIComponent(file.name) }, attaching);
  }
}
