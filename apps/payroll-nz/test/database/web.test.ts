import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { Database } from '../../../../libs/database/src/database.ts';
import { certificate } from '../../../../libs/platform/src/test-certificates.ts';
import { testProvider } from '../../../../libs/signin/test/provider.ts';
import { webServerSettings } from '../../../../libs/signin/src/web/settings.ts';
import { loadMigrations, migrate } from '../../src/database/migrations.ts';
import { run } from '../../src/commands.ts';
import { importEmployees } from '../../src/employees/store.ts';
import { importEmployments } from '../../src/employments/store.ts';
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
  mkdirSync(join(directory, 'pages'));
  writeFileSync(join(directory, 'pages', 'index.html'), '<title>Payroll</title><app-root ngCspNonce="__CSP_NONCE__"></app-root>');
  const settings = webServerSettings(
    {
      PAYROLL_NZ_WEB_CERT: join(directory, 'cert.pem'),
      PAYROLL_NZ_WEB_KEY: join(directory, 'key.pem'),
      PAYROLL_NZ_WEB_ORIGIN: 'https://localhost',
      PAYROLL_NZ_WEB_LISTEN: '127.0.0.1:0',
      PAYROLL_NZ_WEB_ROOT: join(directory, 'pages'),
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
            body: response.headers['content-type']?.startsWith('application/json') ? JSON.parse(text) : text,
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
  const page = await ask('/hours', { cookie });
  assert.equal(page.status, 200);
  assert.ok(page.body.includes('<app-root') && !page.body.includes('__CSP_NONCE__'));
  assert.equal((await ask('/api/nothing', { cookie })).body.error.code, 'not_found');

  const foreign = { method: 'DELETE', cookie, origin: 'https://elsewhere.example' };
  assert.equal((await ask('/api/session', foreign)).status, 403);
  assert.equal((await ask('/api/session', { method: 'DELETE', cookie })).status, 204);
  assert.equal((await ask('/api/session', { cookie })).status, 401);
});

async function signedInAs(role: 'owner' | 'clerk', name: string) {
  const operator = { database: server, tenant, by: 'operator', now: new Date() };
  const { code } = (await addUser(operator, { name, provider: 'test', role, minutes: 30 })) as Issued;
  const begun = await ask('/api/signin', { method: 'POST', body: { provider: 'test', code } });
  const callback = new URL(provider.authorize(begun.body.redirect, { sub: name, email: `${name}@provider.test` }));
  const arrived = await ask(callback.pathname + callback.search, { cookie: begun.cookies[0] });
  return arrived.cookies.find((set) => set.startsWith('__Host-payroll-nz-session='))!;
}

const keysOf = (value: unknown): string[] =>
  typeof value === 'object' && value !== null
    ? Object.entries(value).flatMap(([key, inner]) => [key, ...keysOf(inner)])
    : [];

test('a clerk enters hours and leave, an owner approves them, and no answer to a clerk holds pay', async () => {
  const employees = 'employee,name,born,ird_number,ird_last_digits,ird_reference,bank_account,bank_last_digits,bank_reference';
  const person = 'E1,"Example, Aroha",1990-05-05,given-and-valid,123,ird:abc,not-given,none,none';
  await importEmployees(server, tenant, 'operator', `${employees}\n${person}`);
  const employments = 'employee,role,start,end,end_reason,continues_role,continues_start';
  await importEmployments(server, tenant, 'operator', `${employments}\nE1,Cook,2024-01-08,none,none,none,none`);
  const clerk = await signedInAs('clerk', 'Hana');
  const owner = await signedInAs('owner', 'Ari');

  const answers: unknown[] = [];
  const asClerk = async (path: string, options: { method?: string; body?: unknown } = {}) => {
    const answer = await ask(path, { ...options, cookie: clerk });
    answers.push(answer.body);
    return answer;
  };
  const blank = await asClerk('/api/hours?day=2025-06-04');
  assert.deepEqual([blank.body.from, blank.body.to, blank.body.rows[0].name], ['2025-06-02', '2025-06-08', 'Example, Aroha']);
  const { employmentId } = blank.body.rows[0];
  const worked = { employmentId, date: '2025-06-02', ordinarySeconds: '27000', overtimeSeconds: '0' };
  const hours = await asClerk('/api/hours', { method: 'POST', body: worked });
  assert.equal(hours.status, 201);
  const again = await asClerk('/api/hours', { method: 'POST', body: worked });
  assert.deepEqual([again.status, again.body.error.details], [400, [{ code: 'already_entered' }]]);
  for (const body of [undefined, [], { ...worked, employmentId: 'x' }, { ...worked, date: '2025-02-30' }, { ...worked, ordinarySeconds: 27000 }, { ...worked, overtimeSeconds: '-1' }]) {
    assert.equal((await asClerk('/api/hours', { method: 'POST', body })).status, 400, JSON.stringify(body));
  }
  assert.equal((await asClerk('/api/hours?day=tomorrow')).status, 400);
  const correction = { ...worked, ordinarySeconds: '28800', replaces: hours.body.id };
  const right = await asClerk('/api/hours', { method: 'POST', body: correction });
  const stale = await asClerk('/api/hours', { method: 'POST', body: correction });
  assert.deepEqual([right.status, stale.body.error.details], [201, [{ code: 'not_current' }]]);

  const away = { employmentId, date: '2025-06-03', kind: 'sick', takenSeconds: '28800' };
  const leave = await asClerk('/api/leave', { method: 'POST', body: away });
  assert.equal(leave.status, 201);
  const private_ = { ...away, date: '2025-06-04', kind: 'family-violence' };
  assert.equal((await asClerk('/api/leave', { method: 'POST', body: private_ })).body.error.details[0].code, 'for_owner');
  assert.equal((await ask('/api/leave', { method: 'POST', cookie: owner, body: private_ })).status, 201);
  const listed = (await asClerk('/api/leave?day=2025-06-04')).body.entries;
  assert.deepEqual(
    listed.map((entry: any) => [entry.date, entry.leave?.kind, entry.leave?.takenSeconds]),
    [['2025-06-03', 'sick', '28800'], ['2025-06-04', undefined, undefined]],
  );

  for (const [path, record] of [['/api/hours/approvals', right], ['/api/leave/approvals', leave]] as const) {
    const body = { ids: [record.body.id] };
    assert.equal((await asClerk(path, { method: 'POST', body })).status, 403);
    assert.equal((await ask(path, { method: 'POST', cookie: owner, body })).status, 204);
  }
  const approved = (await asClerk('/api/hours?day=2025-06-02')).body.rows[0].cells[0].record;
  assert.deepEqual([approved.ordinarySeconds, approved.corrects, approved.enteredBy, approved.approvedBy], ['28800', true, 'Hana', 'Ari']);
  assert.equal((await asClerk('/api/leave?day=2025-06-04')).body.entries[0].leave.approvedBy, 'Ari');

  const done = async (path: string, cookie: string, body: object) => {
    const answer = await ask(path, { method: 'POST', cookie, body });
    assert.ok(answer.status < 300, JSON.stringify(answer.body));
    return answer.body?.id as string;
  };
  const monday = (date: string) => ({ employmentId, date, ordinarySeconds: '28800', overtimeSeconds: '0' });
  const leaveOn = (date: string, kind: string) => ({ ...away, date, kind });
  await done('/api/hours', clerk, monday('2025-05-26'));
  const emptied = await done('/api/hours', clerk, monday('2025-05-05'));
  const nothing = await done('/api/hours', clerk, { ...monday('2025-05-05'), ordinarySeconds: '0', replaces: emptied });
  await done('/api/hours/approvals', owner, { ids: [nothing, await done('/api/hours', clerk, monday('2025-06-09'))] });
  const taken = [await done('/api/leave', clerk, leaveOn('2025-05-19', 'unpaid')), await done('/api/leave', clerk, leaveOn('2025-05-12', 'sick'))];
  await done('/api/leave/approvals', owner, { ids: taken });
  assert.equal((await ask('/api/pay-runs', { cookie: owner })).status, 200);

  const asked = `/api/working-day?employment=${employmentId}&day=2025-06-09`;
  const confirmed = { employmentId, date: '2025-06-09', working: true, reason: 'agreed on the day' };
  assert.equal((await asClerk(asked)).status, 403);
  assert.equal((await asClerk('/api/working-days', { method: 'POST', body: confirmed })).status, 403);
  const suggested = (await ask(asked, { cookie: owner })).body;
  assert.deepEqual(suggested, { proposal: { from: 'history', working: false, worked: 2, weeks: 13 }, answer: null, working: null, partWorked: null });
  const answered = await ask('/api/working-days', { method: 'POST', cookie: owner, body: confirmed });
  assert.equal(answered.status, 201);
  for (const body of [{ ...confirmed, working: 'yes' }, { ...confirmed, reason: undefined }, { ...confirmed, date: 'monday' }]) {
    assert.equal((await ask('/api/working-days', { method: 'POST', cookie: owner, body })).status, 400, JSON.stringify(body));
  }
  const resent = await ask('/api/working-days', { method: 'POST', cookie: owner, body: confirmed });
  assert.deepEqual([resent.status, resent.body.error.details], [400, [{ code: 'already_answered' }]]);
  const { answer, working } = (await ask(asked, { cookie: owner })).body;
  assert.deepEqual([answer.id, answer.confirmedBy, working], [answered.body.id, 'Ari', true]);
  const change = { ...confirmed, replaces: answer.id };
  for (const body of [{ ...change, paySeconds: 27000 }, { ...change, paySeconds: '7.5' }, { ...change, paySeconds: '86580' }, { ...change, overtimeSeconds: 3600 }, { ...change, overtimeSeconds: '86580' }, { ...change, averagePay: 'yes' }, { ...change, partDay: 'half' }, { ...change, partDay: 1 }]) {
    assert.equal((await ask('/api/working-days', { method: 'POST', cookie: owner, body })).status, 400, JSON.stringify(body));
  }
  await done('/api/working-days', owner, { ...change, paySeconds: '27000', averagePay: true });
  const stated = (await ask(asked, { cookie: owner })).body.answer;
  assert.deepEqual([stated.paySeconds, stated.averagePay], ['27000', true]);
  assert.equal((await ask('/api/working-day?day=2025-06-09', { cookie: owner })).status, 400);

  const agreement = `/api/holiday-pay-agreement?employment=${employmentId}`;
  const agreed = { employmentId, agreedOn: '2025-03-01' };
  assert.equal((await ask(agreement, { cookie: clerk })).status, 403);
  assert.equal((await ask('/api/holiday-pay-agreements', { method: 'POST', cookie: clerk, body: agreed })).status, 403);
  for (const body of [{ ...agreed, agreedOn: '2025-02-30' }, { ...agreed, agreedOn: undefined }, { ...agreed, employmentId: undefined }]) {
    assert.equal((await ask('/api/holiday-pay-agreements', { method: 'POST', cookie: owner, body })).status, 400, JSON.stringify(body));
  }
  const recorded = await done('/api/holiday-pay-agreements', owner, agreed);
  await done('/api/holiday-pay-agreements', owner, { employmentId, agreedOn: null, replaces: recorded });
  assert.equal((await ask(agreement, { cookie: owner })).body.agreement.agreedOn, null);

  const telling = keysOf(answers).filter((key) => /pay|rate|amount|tax|wage|salary|gross|money|ird|bank|born/i.test(key));
  assert.deepEqual(telling, []);
  assert.ok(!JSON.stringify(answers).includes('family-violence'));
});

test('serve starts from the command line as the server, and names the setting it lacks', async () => {
  const lines: string[] = [];
  const env = { PAYROLL_NZ_INSECURE_DATABASE_CONNECTION: '1', PAYROLL_NZ_DATABASE: at('payroll_nz_server').connectionString };
  const status = await run(['serve'], env, { read: async () => '', say: (line) => lines.push(line), warn: (line) => lines.push(line) });
  assert.deepEqual([status, lines.at(-1)], [2, 'PAYROLL_NZ_WEB_ROOT is not set']);
});

test('an owner adds and puts right people on the page, and a clerk sees only who works here', async () => {
  const clerk = await signedInAs('clerk', 'Mere');
  const owner = await signedInAs('owner', 'Tui');
  const post = (path: string, body: object, cookie = owner) => ask(path, { method: 'POST', cookie, body });
  const notGiven = { state: 'not-given' };
  const starter = { code: 'P1', name: 'Invented, Person', born: '1975-02-02', ird: notGiven, bank: notGiven };
  const job = { code: 'P1', role: 'Baker', start: '1999-03-01', end: null };

  assert.equal((await post('/api/people', starter, clerk)).status, 403);
  assert.equal((await post('/api/people', starter)).status, 204);
  const twice = await post('/api/people', starter);
  assert.deepEqual(twice.body.error.details, [{ column: 'employee', code: 'is already used' }]);
  const unknown = await post('/api/people/changes', { ...starter, code: 'P2' });
  assert.deepEqual(unknown.body.error.details, [{ column: 'employee', code: 'is not on record' }]);
  assert.equal((await post('/api/people/changes', { ...starter, born: '1975-02-03' })).status, 204);
  assert.equal((await post('/api/people/employments', job)).status, 204);
  const again = await post('/api/people/employments', job);
  assert.deepEqual(again.body.error.details, [{ column: 'start', code: 'is already on record for this role' }]);
  const injected = await post('/api/people', { ...starter, code: 'P3', name: `One\rP4,Two,1990-01-01,not-given,none,none,not-given,none,none` });
  assert.deepEqual(injected.body.error.details, [{ column: 'name', code: 'starts like a spreadsheet formula or holds a control character' }]);
  const ended = await post('/api/people/ends', { ...job, end: '2025-05-30', endReason: 'resigned' });
  assert.deepEqual([ended.status, ended.body.paidAfter], [200, []]);
  assert.equal((await post('/api/people/ends', { ...job, start: '2025-03-04', end: null })).status, 404);
  const columns = 'employee,role,start,end,end_reason,continues_role,continues_start';
  await importEmployments(server, tenant, 'operator', `${columns}\nP1,Chef,2025-06-02,none,none,Baker,1999-03-01`);
  const chef = { code: 'P1', role: 'Chef', start: '2025-06-02' };
  for (const end of [{ end: '2025-06-20', endReason: 'resigned' }, { end: null }]) {
    const answer = await post('/api/people/ends', { ...chef, ...end });
    assert.deepEqual([answer.status, answer.body.paidAfter], [200, []], JSON.stringify(answer.body));
  }

  const seen = (await ask('/api/people', { cookie: clerk })).body.people.find((one: any) => one.code === 'P1');
  const worked = [{ role: 'Baker', start: '1999-03-01', end: '2025-05-30' }, { role: 'Chef', start: '2025-06-02', end: null }];
  assert.deepEqual(seen, { code: 'P1', name: 'Invented, Person', employments: worked });
  assert.equal((await ask('/api/people/person?code=P1', { cookie: clerk })).status, 403);
  const person = (await ask('/api/people/person?code=P1', { cookie: owner })).body;
  assert.deepEqual([person.born, person.employments[0].endReason, person.missing], ['1975-02-03', 'resigned', ['declaration', 'terms']]);
  assert.equal((await ask('/api/people/person?code=P4', { cookie: owner })).status, 404);
  assert.equal((await ask('/api/people/person?code=P9', { cookie: owner })).status, 404);
});
