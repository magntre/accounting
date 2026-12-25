import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect } from 'node:tls';
import { after, before, test } from 'node:test';
import type { Database } from '../../../database/src/database.ts';
import { certificate } from '../../../platform/src/test-certificates.ts';
import { renderedSettings } from '../../../signin/src/web/settings.ts';
import { servePages, startPages } from './serve.ts';

const directory = mkdtempSync(join(tmpdir(), 'sending-pages-'));
const authority = certificate('ca', 'ec');
const origin = 'https://localhost';
let lines: string[] = [];
let web: Awaited<ReturnType<typeof startPages>>;
const pages = { title: 'People', column: 'IRD number', missing: 'Not given', list: async () => ({ rows: [], more: false }) };
let reachable = true;
let env: Record<string, string>;

const database = {
  read: async () => {
    if (!reachable) throw new Error('no database');
  },
} as unknown as Database;

before(async () => {
  const named = certificate('localhost', 'ec', authority);
  writeFileSync(join(directory, 'cert.pem'), named.cert);
  writeFileSync(join(directory, 'key.pem'), named.key);
  env = {
    OTHER_WEB_CERT: join(directory, 'cert.pem'),
    OTHER_WEB_KEY: join(directory, 'key.pem'),
    OTHER_WEB_ORIGIN: origin,
    OTHER_WEB_LISTEN: '127.0.0.1:0',
  };
  const settings = renderedSettings(env, 'OTHER', Date.now());
  web = await startPages({ name: 'other', prefix: 'OTHER', pages }, database, settings, (line) => lines.push(line));
});

after(async () => {
  await web.close();
  rmSync(directory, { recursive: true });
});

function ask(path: string, { method = 'GET', headers = {}, body = '' } = {}) {
  return new Promise<{ status: number; headers: Record<string, unknown>; body: string }>((resolve, reject) => {
    const asked = request(
      {
        host: '127.0.0.1',
        port: web.port,
        servername: 'localhost',
        ca: authority.cert,
        agent: false,
        method,
        path,
        headers: { host: 'localhost', ...headers },
      },
      (response) => {
        let text = '';
        response.on('data', (chunk) => (text += chunk));
        response.on('end', () => resolve({ status: response.statusCode!, headers: response.headers, body: text }));
      },
    );
    asked.on('error', reject);
    asked.end(body);
  });
}

const posted = (path: string, body: string, from = origin) =>
  ask(path, { method: 'POST', body, headers: { origin: from, 'content-type': 'application/x-www-form-urlencoded' } });

test('the sign-in page is served with a style that its own nonce allows', async () => {
  const { status, headers, body } = await ask('/signin');
  assert.equal(status, 200);
  const nonce = /style-src 'self' 'nonce-([^']+)'/.exec(String(headers['content-security-policy']))?.[1];
  assert.ok(body.includes(`<style nonce="${nonce}">:root {`));
  assert.match(body, /No sign-in provider is set up/);
});

test('without a session the list and signing out lead to signing in', async () => {
  const cookie = '__Host-other-session=';
  for (const answer of [await ask('/'), await ask('/', { headers: { cookie } }), await posted('/signout', '')]) {
    assert.equal(answer.status, 303);
    assert.equal(answer.headers.location, '/signin');
  }
});

test('a form is read, and one from another site or with an unknown provider is refused', async () => {
  assert.equal((await posted('/auth/signin', 'provider=none&code=')).status, 400);
  assert.equal((await posted('/auth/signin', 'provider=none', 'https://elsewhere.example')).status, 403);
  assert.equal((await posted('/auth/signin', `provider=${'a'.repeat(5000)}`)).status, 413);
});

test('a return from a provider that no sign-in started goes on to say so', async () => {
  const { status, body } = await ask('/auth/callback?state=x&code=y');
  assert.equal(status, 200);
  assert.match(body, /url=\/signin\?error=signin_failed/);
});

test('health follows the database, and anything else is not there', async () => {
  assert.equal((await ask('/healthz', { method: 'HEAD' })).status, 200);
  reachable = false;
  assert.equal((await ask('/healthz')).status, 503);
  assert.equal((await ask('/people')).status, 404);
  assert.match(lines.join('\n'), /"route":"\/healthz","status":503/);
});

test('nothing older than TLS 1.3 is spoken', async () => {
  const refused = new Promise((resolve, reject) => {
    const socket = connect({ host: '127.0.0.1', port: web.port, ca: authority.cert, servername: 'localhost', maxVersion: 'TLSv1.2' });
    socket.on('secureConnect', () => resolve(socket.end()));
    socket.on('error', reject);
  });
  await assert.rejects(refused, /protocol version/);
});

test('the serve command serves until it is told to stop', async () => {
  const said: string[] = [];
  await servePages({ name: 'other', prefix: 'OTHER', pages }, database, env, {
    say: (line) => {
      said.push(line);
      if (line.startsWith('other serves')) process.emit('SIGTERM');
    },
    warn: () => {},
  });
  assert.deepEqual(said, [`other serves its pages at ${origin}`]);
});
