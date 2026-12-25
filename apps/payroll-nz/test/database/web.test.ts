import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { Database } from '../../../../libs/database/src/database.ts';
import { certificate } from '../../../../libs/platform/src/test-certificates.ts';
import { testProvider } from '../../../../libs/signin/test/provider.ts';
import { renderedSettings } from '../../../../libs/signin/src/web/settings.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';
import { run } from '../../src/commands.ts';
import { setup } from '../../src/setup.ts';
import { addUser, type Issued } from '../../src/users/users.ts';
import { startWeb } from '../../src/web/serve.ts';

const name = `test_${randomUUID().replaceAll('-', '')}`;
const at = (user: string, database = name) => ({ connectionString: `postgres://${user}@postgres:5432/${database}` });
const tenant = randomUUID();
const provider = testProvider();
const directory = mkdtempSync(join(tmpdir(), 'payroll-web-'));
const authority = certificate('ca', 'ec');

let server: Database;
let web: Awaited<ReturnType<typeof startWeb>>;

async function connected(user: string, work: (client: pg.Client) => Promise<unknown>, database = name) {
  const client = new pg.Client(at(user, database));
  await client.connect();
  try {
    await work(client);
  } finally {
    await client.end();
  }
}

before(async () => {
  await connected('postgres', (client) => client.query(`CREATE DATABASE ${name} OWNER payroll_nz_migrator`), 'postgres');
  await connected('payroll_nz_migrator', (client) => migrate(client, loadMigrations()));
  server = new Database(new pg.Pool({ ...at('payroll_nz_server'), max: 2 }));
  const named = certificate('localhost', 'ec', authority);
  writeFileSync(join(directory, 'cert.pem'), named.cert);
  writeFileSync(join(directory, 'key.pem'), named.key);
  const settings = renderedSettings(
    {
      PAYROLL_NZ_WEB_CERT: join(directory, 'cert.pem'),
      PAYROLL_NZ_WEB_KEY: join(directory, 'key.pem'),
      PAYROLL_NZ_WEB_ORIGIN: 'https://localhost',
      PAYROLL_NZ_WEB_LISTEN: '127.0.0.1:0',
    },
    'PAYROLL_NZ',
    Date.now(),
  );
  web = await startWeb({ ...settings, providers: [provider.settings] }, server, () => undefined, { fetch: provider.fetch });
});

after(async () => {
  await web?.close();
  await server?.close();
  await connected('postgres', (client) => client.query(`DROP DATABASE ${name}`), 'postgres');
  rmSync(directory, { recursive: true });
});

function ask(path: string, { method = 'GET', cookie = '', origin = 'https://localhost', body }: { method?: string; cookie?: string; origin?: string; body?: unknown } = {}) {
  const headers = {
    host: 'localhost',
    cookie,
    ...(method !== 'GET' && { origin, 'content-type': 'application/json' }),
  };
  return new Promise<{ status: number; cookies: string[]; location?: string; caching?: string; body: any }>((resolve, reject) => {
    const asked = request(
      { host: '127.0.0.1', port: web.port, servername: 'localhost', ca: authority.cert, agent: false, method, path, headers },
      (response) => {
        let text = '';
        response.on('data', (chunk) => (text += chunk));
        response.on('end', () =>
          resolve({
            status: response.statusCode!,
            cookies: (response.headers['set-cookie'] ?? []).map((set) => set.split(';')[0]!),
            location: response.headers.location,
            caching: response.headers['cache-control'],
            body: text && JSON.parse(text),
          }),
        );
      },
    );
    asked.on('error', reject);
    asked.end(body === undefined ? '' : JSON.stringify(body));
  });
}

test('a user added by the operator signs in, is told what their role may do, and signs out', async () => {
  assert.ok(!('refused' in (await setup(server, randomUUID(), 'Europe/London'))));
  assert.ok(!('refused' in (await setup(server, tenant, 'Pacific/Auckland'))));
  const operator = { database: server, tenant, by: 'operator', now: new Date() };
  const { code } = (await addUser(operator, { name: 'Sam', provider: 'test', role: 'clerk', minutes: 30 })) as Issued;
  assert.equal((await ask('/api/session')).status, 401);

  const begun = await ask('/api/signin', { method: 'POST', body: { provider: 'test', code } });
  const callback = new URL(provider.authorize(begun.body.redirect, { sub: 'sam', email: 'sam@provider.test' }));
  const arrived = await ask(callback.pathname + callback.search, { cookie: begun.cookies[0] });
  assert.deepEqual([arrived.status, arrived.location], [303, '/']);
  const cookie = arrived.cookies.find((set) => set.startsWith('__Host-payroll-nz-session='))!;

  const session = await ask('/api/session', { cookie });
  const permissions = ['employees.read', 'hours.read', 'hours.enter', 'leave.read', 'leave.enter'];
  assert.deepEqual(session.body, { user: { name: 'Sam' }, permissions, timeZone: 'Pacific/Auckland' });
  assert.equal(session.caching, 'no-store');
  assert.equal((await ask('/healthz')).status, 200);

  const foreign = { method: 'DELETE', cookie, origin: 'https://elsewhere.example' };
  assert.equal((await ask('/api/session', foreign)).status, 403);
  assert.equal((await ask('/api/session', { method: 'DELETE', cookie })).status, 204);
  assert.equal((await ask('/api/session', { cookie })).status, 401);
});

test('serve starts from the command line as the server, and names the setting it lacks', async () => {
  const lines: string[] = [];
  const env = { PAYROLL_NZ_INSECURE_DATABASE_CONNECTION: '1', PAYROLL_NZ_DATABASE: at('payroll_nz_server').connectionString };
  const status = await run(['serve'], env, { read: async () => '', say: (line) => lines.push(line), warn: (line) => lines.push(line) });
  assert.deepEqual([status, lines.at(-1)], [2, 'PAYROLL_NZ_WEB_CERT is not set']);
});
