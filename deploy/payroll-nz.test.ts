import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { test, type TestContext } from 'node:test';

const root = resolve(import.meta.dirname, '..');
const bundleFiles = join(import.meta.dirname, 'payroll-nz');
const read = (path: string) => readFileSync(join(root, path), 'utf8');

const fakeOpenssl = `#!/bin/sh
case $1 in
  genpkey | req | x509)
    while [ $# -gt 0 ]; do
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
  *" ps -q web") echo web-container ;;
  "inspect "*) echo 2026-01-01T00:00:00Z ;;
  *" logs --since 2026-01-01T00:00:00Z web") [ -n "\${SILENT:-}" ] || echo 'payroll-nz serves at https://pay.example' ;;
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
  assert.ok(served.at(' stop web') >= 0);
  assert.ok(served.at(' stop web') < served.at(' --no-deps migrate'));
  assert.ok(served.at(' --no-deps migrate') < served.at(' --no-deps payroll check'));
  const kept = served.made.findIndex((call) => call.includes(' --no-deps payroll journal keep --tenant '));
  assert.ok(served.at(' --no-deps payroll check') < kept);
  assert.ok(kept < served.at(' up --detach web'));
  for (const step of ['migrate', 'check']) {
    const broken = setup({ BROKEN: step });
    assert.equal(broken.status, 1);
    assert.equal(broken.at(' up --detach web'), -1);
  }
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
