import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gate, RateLimit } from '../../../signin/src/web/limits.ts';
import { routes, type Served } from './routes.ts';
import { SignInError } from '../../../signin/src/flow.ts';
import type { Session } from '../../../signin/src/sessions.ts';

const begins = async () => ({ redirect: 'https://provider.example', cookie: 'a=b' });

function visit(role: string | undefined, method: string, path: string, calls: string[], begin = begins) {
  const session = role ? { tenant: 't1', user: 'u1', role, token: Buffer.alloc(1) } : undefined;
  const served: Served = {
    app: 'other',
    style: '',
    signIn: {
      providers: () => [],
      begin,
      finish: async () => ({ location: '/', cookies: [] }),
      sessionKey: () => 'key',
      session: async () => session as unknown as Session | undefined,
      signOut: async () => (calls.push('signed out'), 'session=; Max-Age=0'),
    },
    limit: new RateLimit(100, () => 0),
    lookups: gate(1, 1, 1000),
    form: async () => undefined,
    list: async (tenant) => {
      calls.push(`listed ${tenant}`);
      return { title: 'People', column: 'IRD number', missing: 'Not given', rows: [{ ref: 'e-1', name: 'Ana' }], more: false };
    },
    probe: async () => undefined,
  };
  return new Promise<{ status: number; headers: Record<string, unknown>; body: string }>((resolve) => {
    const headers: Record<string, unknown> = {};
    const response = {
      locals: { requestId: 'r' },
      statusCode: 200,
      headersSent: false,
      setHeader: (name: string, value: unknown) => (headers[name] = value),
      end(body = '') {
        resolve({ status: this.statusCode, headers, body });
      },
    };
    routes(served)({ method, path, url: path, headers: {} } as never, response as never, () => {});
  });
}

test('an owner is shown the list of their own tenant', async () => {
  const calls: string[] = [];
  const { status, body } = await visit('owner', 'GET', '/', calls);
  assert.equal(status, 200);
  assert.match(body, /Ana/);
  assert.deepEqual(calls, ['listed t1']);
});

test('signing out ends the session and clears its cookie', async () => {
  const calls: string[] = [];
  const { status, headers } = await visit('owner', 'POST', '/signout', calls);
  assert.deepEqual([status, headers['Location'], headers['Set-Cookie']], [303, '/signin', ['session=; Max-Age=0']]);
  assert.deepEqual(calls, ['signed out']);
});

test('another role is refused and nothing is read', async () => {
  const calls: string[] = [];
  assert.equal((await visit('other', 'GET', '/', calls)).status, 403);
  assert.deepEqual(calls, []);
});

test('a provider is left for by a page that goes on by itself', async () => {
  const { status, headers, body } = await visit(undefined, 'POST', '/auth/signin', []);
  assert.deepEqual([status, headers['Set-Cookie']], [200, 'a=b']);
  assert.match(body, /url=https:\/\/provider\.example/);
});

test('a provider that cannot be reached is said so on the sign-in page', async () => {
  const unreachable = async () => {
    throw new SignInError('provider_unavailable');
  };
  const { status, headers } = await visit(undefined, 'POST', '/auth/signin', [], unreachable);
  assert.deepEqual([status, headers['Location']], [303, '/signin?error=provider_unavailable']);
});
