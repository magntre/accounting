import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Database } from '../../../../libs/database/src/database.ts';
import type { Session } from '../../../../libs/signin/src/sessions.ts';
import { gate, RateLimit } from '../../../../libs/signin/src/web/limits.ts';
import type { Response } from '../../../../libs/signin/src/web/response.ts';
import { api } from './api.ts';
import { anyone, dispatch, json, signedIn, type Route } from './routes.ts';

type Asked = { role?: string; limit?: number; table?: Record<string, Route> };

const act = async (_request: unknown, response: Response) => json(response, 'served');
const table: Record<string, Route> = {
  'GET /open': { needs: anyone, act },
  'GET /entry': { needs: 'hours.enter', act },
  'GET /pay': { needs: 'pay.read', act },
  'GET /mine': { needs: signedIn, act },
  'GET /unnamed': { act } as unknown as Route,
  'GET /broken': {
    needs: anyone,
    act: async () => {
      throw new Error('broken');
    },
  },
};

async function ask(path: string, { role, limit = 10, table: routes = table }: Asked = {}, method = 'GET') {
  let read = false;
  const serve = dispatch(
    {
      signIn: {
        sessionKey: (cookie) => cookie,
        session: async () => (role ? ({ tenant: 'T', user: 'U', name: 'Sam', role } as Session) : undefined),
      },
      limit: new RateLimit(limit, () => 0),
      lookups: gate(1, 1, 1000),
      bodies: async () => void (read = true),
    },
    routes,
  );
  const headers: Record<string, unknown> = {};
  const response = { locals: { requestId: 'R' }, statusCode: 200, setHeader: (name: string, value: unknown) => void (headers[name] = value) };
  const body = await new Promise<string>((resolve) => {
    Object.assign(response, { end: resolve });
    const request = { method, path, headers: { cookie: role && 'token' } };
    serve(request as never, response as unknown as Response, () => resolve('passed on'));
  });
  return { status: response.statusCode, body, headers, read, locals: response.locals as Response['locals'] };
}

test('a route is served only to a role that has the permission it names', async () => {
  const statuses = async (path: string) =>
    Promise.all([undefined, 'clerk', 'owner', 'stranger'].map(async (role) => (await ask(path, { role })).status));
  assert.deepEqual(await statuses('/open'), [200, 200, 200, 200]);
  assert.deepEqual(await statuses('/entry'), [401, 200, 200, 403]);
  assert.deepEqual(await statuses('/pay'), [401, 403, 200, 403]);
  assert.deepEqual(await statuses('/mine'), [401, 200, 200, 403]);
  assert.deepEqual(await statuses('/unnamed'), [401, 401, 401, 401]);
  assert.deepEqual(await statuses('/api/nothing'), [404, 404, 404, 404]);
  assert.equal((await ask('/hours')).body, 'passed on');
  assert.equal((await ask('/hours', {}, 'POST')).status, 404);
  assert.deepEqual(await statuses('/broken'), [500, 500, 500, 500]);
});

test('a body is read only for a request that is let in, and the log learns who asked', async () => {
  assert.equal((await ask('/pay', { role: 'clerk' })).read, false);
  const served = await ask('/pay', { role: 'owner' });
  assert.equal(served.read, true);
  assert.deepEqual(served.locals.who, { tenant: 'T', user: 'U' });
  assert.equal((await ask('/entry', { role: 'clerk' }, 'HEAD')).status, 200);
});

test('a session that asks too often is told when to ask again', async () => {
  const { status, headers } = await ask('/pay', { role: 'owner', limit: 0 });
  assert.equal(status, 429);
  assert.ok(Number(headers['Retry-After']) > 0);
});

test('only health and signing in are open to someone not signed in', () => {
  const routes = api({ signIn: {} as never, database: {} as Database, probe: async () => undefined });
  const open = Object.entries(routes).filter(([, route]) => route.needs === anyone);
  assert.deepEqual(open.map(([name]) => name), ['GET /healthz', 'GET /api/signin/providers', 'POST /api/signin', 'GET /auth/callback']);
});
