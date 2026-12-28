import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { test, type TestContext } from 'node:test';

const root = resolve(import.meta.dirname, '..');
const bundleFiles = join(import.meta.dirname, 'payroll-nz');
const read = (path: string) => readFileSync(join(root, path), 'utf8');

const fakeOpenssl = `#!/bin/sh
case $1 in
  x509) case "$*" in *-checkhost*) echo "Hostname payroll-postgres does \${NAMELESS:+NOT }match certificate"; exit 0 ;; esac ;;
esac
case $1 in
  genpkey | req | x509)
    while [ $# -gt 0 ]; do
      [ "$1" = -extfile ] && cat "$2" >> "$CALLS.extensions"
      [ "$1" = -out ] && echo made > "$2"
      shift
    done ;;
  *) exec /usr/bin/openssl "$@" ;;
esac
`;

const fakeDocker = `#!/bin/sh
echo "$*" >> "$CALLS"
case "$*" in
  *" --no-deps migrate") [ "\${BROKEN:-}" != migrate ] || exit 1 ;;
  *" --no-deps payroll check") [ "\${BROKEN:-}" != check ] || exit 1 ;;
  *" ps -q web" | *" ps -q sender") echo web-container ;;
  "inspect "*) echo 2026-01-01T00:00:00Z ;;
  *" logs --since 2026-01-01T00:00:00Z web") [ -n "\${SILENT:-}" ] || echo 'payroll-nz serves at https://pay.example' ;;
  *" logs --since 2026-01-01T00:00:00Z sender") [ -n "\${MUTE:-}" ] || echo 'payroll-nz sends approved pay runs to the books' ;;
esac
`;

function sandbox(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'payroll-bundle-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  for (const [name, script] of [['openssl', fakeOpenssl], ['docker', fakeDocker], ['chown', '#!/bin/sh\n']] as const) {
    writeFileSync(join(bin, name), script);
    chmodSync(join(bin, name), 0o755);
  }
  const home = join(dir, 'home');
  const calls = join(dir, 'calls');
  const run = (script: string, env: Record<string, string> = {}, directory = bundleFiles) =>
    spawnSync('sh', [join(directory, script)], {
      env: { PATH: `${bin}:/usr/bin:/bin`, CALLS: calls, ...env },
      encoding: 'utf8',
      timeout: 30_000,
    });
  return { dir, home, authorities: join(dir, 'ca'), calls, run };
}

test('the files of a payroll installation are made once and hold separate passwords', (t) => {
  const { home, authorities, run } = sandbox(t);
  mkdirSync(authorities);
  const files = () => run('files.sh', { BUNDLE: home, AUTHORITIES: authorities });
  const held = (path: string) => readFileSync(join(home, path), 'utf8');
  const first = files();
  assert.equal(first.status, 0, first.stderr);
  const server = held('app/database.password');
  assert.equal(server, held('postgres/server.password'));
  assert.equal(held('migrator/database.password'), held('postgres/migrator.password'));
  assert.notEqual(server, held('migrator/database.password'));
  assert.match(held('postgres/pg_hba.conf'), /^hostnossl +all +all +all +reject$/m);
  assert.match(held('postgres/pg_hba.conf'), /^hostssl +payroll_nz +payroll_nz_sender +all +scram-sha-256$/m);
  assert.doesNotMatch(held('postgres/pg_hba.conf'), /trust/);
  const tenant = held('tenant');
  assert.equal(files().status, 0);
  assert.equal(held('app/database.password'), server);
  assert.equal(held('tenant'), tenant);
  assert.equal(statSync(join(home, 'app/database.password')).mode & 0o777, 0o400);
  renameSync(authorities, `${authorities}-away`);
  mkdirSync(authorities);
  rmSync(join(home, 'postgres/server.pem'));
  const renewed = files();
  assert.equal(renewed.status, 1);
  assert.match(renewed.stderr, /bring the authorities back/);
});

test('a sender beside accounting gets a secret of its own and one caller with one scope', (t) => {
  const { home, authorities, calls, run } = sandbox(t);
  mkdirSync(authorities);
  const files = (env: Record<string, string> = {}) => run('files.sh', { BUNDLE: home, AUTHORITIES: authorities, ...env });
  const held = (path: string) => readFileSync(join(home, path), 'utf8');
  const alone = files();
  assert.equal(alone.status, 0, alone.stderr);
  assert.equal(existsSync(join(home, 'journal')), false);
  assert.doesNotMatch(alone.stderr, /caller/);
  assert.match(readFileSync(`${calls}.extensions`, 'utf8'), /^subjectAltName=DNS:postgres,DNS:payroll-postgres$/m);
  mkdirSync(join(home, 'journal'));
  writeFileSync(join(home, 'journal/accounting-core-ca.pem'), 'core');
  const half = files();
  assert.equal(half.status, 1);
  assert.match(half.stderr, /journal\/accounting-server-ca\.pem is missing/);
  writeFileSync(join(home, 'journal/accounting-server-ca.pem'), 'server');
  const nameless = files({ NAMELESS: '1' });
  assert.equal(nameless.status, 1);
  assert.match(nameless.stderr, /does not name payroll-postgres/);
  const joined = files();
  assert.equal(joined.status, 0, joined.stderr);
  const caller = JSON.parse(joined.stderr.slice(joined.stderr.indexOf('{'), joined.stderr.lastIndexOf('}') + 1));
  const digest = createHash('sha384').update(held('journal/core.secret')).digest('base64url');
  assert.deepEqual(caller, {
    name: 'payroll',
    secrets: [digest],
    grants: [{ target: 'accounting', tenants: [held('tenant').trim()], scopes: ['accounting.payroll'] }],
  });
  assert.equal(held('journal/database.password'), held('postgres/sender.password'));
  assert.deepEqual(readdirSync(join(home, 'journal')).sort(), [
    'accounting-core-ca.pem',
    'accounting-server-ca.pem',
    'core.secret',
    'database-ca.pem',
    'database.password',
  ]);
  assert.equal(statSync(join(home, 'journal/core.secret')).mode & 0o777, 0o400);
  const secret = held('journal/core.secret');
  assert.equal(files().status, 0);
  assert.equal(held('journal/core.secret'), secret);
});

test('only the sender of a payroll installation reaches accounting, and it publishes nothing', () => {
  const compose = read('deploy/payroll-nz/compose.yaml').split(/^networks:$/m)[0]!;
  const [shared, ...services] = compose.split(/^  (?=[a-z]+:$)/m);
  assert.doesNotMatch(shared!, /accounting|ports:|env_file:/);
  const beside = services.filter((service) => /^ {4}networks:.*(\n {6}.*)*accounting/m.test(service));
  assert.equal(beside.length, 1);
  assert.match(beside[0]!, /^sender:/);
  assert.doesNotMatch(beside[0]!, /ports:|\/app:|\/web:|\/postgres:\/|env_file/);
});

test('the web server starts only after the database is migrated and checked, and only with web.env', (t) => {
  const { home, calls, run } = sandbox(t);
  const setup = (env: Record<string, string> = {}) => {
    rmSync(calls, { force: true });
    const result = run('setup', { PAYROLL_HOME: home, PAYROLL_WAIT: '0', ...env });
    const made = existsSync(calls) ? readFileSync(calls, 'utf8').split('\n') : [];
    const at = (end: string) => made.findIndex((call) => call.endsWith(end));
    return { ...result, made, at };
  };
  const bare = setup();
  assert.equal(bare.status, 0, bare.stderr);
  assert.equal(bare.at(' up --detach web'), -1);
  writeFileSync(join(home, 'web.env'), '');
  const served = setup();
  assert.equal(served.status, 0, served.stderr);
  assert.ok(served.at(' stop web sender') >= 0);
  assert.ok(served.at(' stop web sender') < served.at(' --no-deps migrate'));
  assert.ok(served.at(' --no-deps migrate') < served.at(' --no-deps payroll check'));
  const kept = served.made.findIndex((call) => call.includes(' --no-deps payroll journal keep --tenant '));
  assert.ok(served.at(' --no-deps payroll check') < kept);
  assert.ok(kept < served.at(' up --detach web'));
  assert.equal(served.at(' up --detach sender'), -1);
  mkdirSync(join(home, 'journal'));
  writeFileSync(join(home, 'journal/accounting-core-ca.pem'), 'core');
  const beside = setup();
  assert.equal(beside.status, 0, beside.stderr);
  assert.ok(beside.at(' stop web sender') < beside.at(' --no-deps migrate'));
  assert.ok(beside.at(' up --detach sender') > beside.at(' --no-deps payroll check'));
  for (const step of ['migrate', 'check']) {
    const broken = setup({ BROKEN: step });
    assert.equal(broken.status, 1);
    assert.equal(broken.at(' up --detach web'), -1);
    assert.equal(broken.at(' up --detach sender'), -1);
  }
  const mute = setup({ MUTE: '1' });
  assert.equal(mute.status, 1);
  assert.match(mute.stderr, /the sender did not start/);
  assert.equal(setup({ SILENT: '1' }).status, 1);
});

test('payroll setup makes what containers mount from an owner-only checkout readable', (t) => {
  const { dir, home, run } = sandbox(t);
  const copy = join(dir, 'checkout/deploy');
  cpSync(import.meta.dirname, copy, { recursive: true });
  const mounted = ['payroll-nz/files.sh', 'certificates.sh', 'expiry.sh'].map((name) => join(copy, name));
  for (const path of mounted) chmodSync(path, statSync(path).mode & 0o700);
  const result = run('setup', { PAYROLL_HOME: home, PAYROLL_WAIT: '0' }, join(copy, 'payroll-nz'));
  assert.equal(result.status, 0, result.stderr);
  for (const path of mounted) assert.ok(statSync(path).mode & 0o004, path);
});

test("payroll's database server runs with the same settings as accounting's", () => {
  const command = (path: string) => /\n  postgres:\n.*?\n    command:\n(.*?)\n    volumes:/s.exec(read(path))![1];
  assert.equal(command('deploy/payroll-nz/compose.yaml'), command('deploy/compose.yaml'));
});

test('the payroll image holds every file its server loads', () => {
  const image = read('apps/payroll-nz/Dockerfile').split(/^FROM /m).at(-1)!;
  const copied = [...image.matchAll(/^COPY (?!--)(.+)$/gm)].flatMap(([, line]) => line!.split(' ').slice(0, -1));
  const reached = new Set<string>();
  const loaded = new Set<string>();
  const imports = /(?:^(?:import|export)\b(?! type )(?:[^;'"]*?\bfrom)?|\bimport\()\s*['"](\.[^'"]+)['"]/gm;
  const follow = (file: string) => {
    if (reached.has(file)) return;
    reached.add(file);
    const source = readFileSync(file, 'utf8');
    for (const [, from] of source.matchAll(imports)) follow(resolve(dirname(file), from!));
    for (const [, path] of source.matchAll(/new URL\('(\.[^']+)', import\.meta\.url\)/g)) {
      loaded.add(resolve(dirname(file), path!));
    }
  };
  follow(join(root, 'apps/payroll-nz/src/main.ts'));
  const missing = [...reached, ...loaded]
    .map((file) => relative(root, file))
    .filter((file) => !copied.some((path) => file === path || file.startsWith(`${path}/`)));
  assert.ok(reached.size > 30);
  assert.ok(loaded.size >= 2);
  assert.deepEqual(missing, []);
});
