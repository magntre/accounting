import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';

const deploy = import.meta.dirname;

const fakeOpenssl = `#!/bin/sh
echo "openssl $*" >> "$CALLS"
case $1 in
  genpkey | req | x509)
    while [ $# -gt 0 ]; do
      [ "$1" = -out ] && printf '%s %s\\n' made "$$" > "$2"
      shift
    done ;;
  *) exec /usr/bin/openssl "$@" ;;
esac
`;

const fakeDocker = `#!/bin/sh
echo "$*" >> "$CALLS"
case "$*" in
  *" --no-deps migrate") [ -z "\${BROKEN:-}" ] || exit 1 ;;
  "image inspect"* | "build "* | "pull "*) echo "sha256:$(printf %064d 1)" ;;
  "inspect "*) echo 2026-01-01T00:00:00Z ;;
  *" ps -q ledger") echo ledger-container ;;
  *" logs "*)
    [ -n "\${SILENT:-}" ] || echo 'Ready: a usable key set'
    [ -n "\${SILENT:-}\${UNREGISTERED:-}" ] || echo 'accepted the registration' ;;
esac
`;

function sandbox(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'bundle-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bin = join(root, 'bin');
  mkdirSync(bin);
  for (const [name, script] of [['openssl', fakeOpenssl], ['docker', fakeDocker]] as const) {
    writeFileSync(join(bin, name), script);
    chmodSync(join(bin, name), 0o755);
  }
  return {
    bundle: join(root, 'bundle'),
    authorities: join(root, 'ca'),
    calls: join(root, 'calls'),
    env: { PATH: `${bin}:/usr/bin:/bin`, CALLS: join(root, 'calls') },
  };
}

type Sandbox = ReturnType<typeof sandbox>;

function files({ bundle, authorities, env }: Sandbox) {
  mkdirSync(authorities, { recursive: true });
  return spawnSync('sh', [join(deploy, 'files.sh')], {
    env: { ...env, BUNDLE: bundle, AUTHORITIES: authorities },
    encoding: 'utf8',
    timeout: 30_000,
  });
}

function setup({ bundle, env }: Sandbox, extra: Record<string, string> = {}) {
  return spawnSync('sh', [join(deploy, 'setup')], {
    env: { ...env, MAGNTRE_HOME: bundle, MAGNTRE_WAIT: '0', ...extra },
    encoding: 'utf8',
    timeout: 30_000,
  });
}

function snapshot(directory: string) {
  return readdirSync(directory, { recursive: true, encoding: 'utf8' })
    .filter((name) => statSync(join(directory, name)).isFile())
    .sort()
    .map((name) => [name, statSync(join(directory, name)).mtimeMs, readFileSync(join(directory, name), 'utf8')]);
}

test('running the files step again changes no file', (t) => {
  const box = sandbox(t);
  assert.equal(files(box).status, 0);
  const first = [snapshot(box.bundle), snapshot(box.authorities)];
  assert.equal(files(box).status, 0);
  assert.deepEqual([snapshot(box.bundle), snapshot(box.authorities)], first);
});

test('the core is given the digest of the secret the ledger holds', (t) => {
  const box = sandbox(t);
  files(box);
  const secret = readFileSync(join(box.bundle, 'ledger/core.secret'), 'utf8');
  const config = JSON.parse(readFileSync(join(box.bundle, 'core/config.json'), 'utf8'));
  assert.match(secret, /^[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(config.callers, [
    { name: 'ledger-service', secrets: [createHash('sha384').update(secret).digest('base64url')] },
  ]);
});

test('secrets and keys are readable only by their owner, certificates by all', (t) => {
  const box = sandbox(t);
  files(box);
  for (const [name, owner] of [
    ['core/signing.key', 65532],
    ['ledger/server.key', 1654],
    ['migrator/migrator.pgpass', 1654],
    ['postgres/server.key', 999],
  ] as const) {
    assert.equal(statSync(join(box.bundle, name)).uid, owner, name);
  }
  for (const [name, mode] of [
    ['ledger/core.secret', 0o400],
    ['ledger/server.key', 0o400],
    ['ledger/server.pgpass', 0o400],
    ['postgres/superuser.password', 0o400],
    ['core/signing.key', 0o400],
    ['core/config.json', 0o444],
    ['ledger/server.pem', 0o444],
  ] as const) {
    assert.equal(statSync(join(box.bundle, name)).mode & 0o777, mode, name);
  }
});

test('a removed certificate is issued again under the same key', (t) => {
  const box = sandbox(t);
  files(box);
  const read = (name: string) => readFileSync(join(box.bundle, name), 'utf8');
  const [key, certificate] = [read('ledger/server.key'), read('ledger/server.pem')];
  rmSync(join(box.bundle, 'ledger/server.pem'), { force: true });
  assert.equal(files(box).status, 0);
  assert.equal(read('ledger/server.key'), key);
  assert.notEqual(read('ledger/server.pem'), certificate);
});

test('every key made is ML-DSA-87, and the core keeps its own as seeds', (t) => {
  const box = sandbox(t);
  files(box);
  const made = readFileSync(box.calls, 'utf8').split('\n').filter((call) => call.startsWith('openssl genpkey '));
  assert.equal(made.length, 7);
  for (const call of made) assert.match(call, / -algorithm ML-DSA-87 /);
  assert.deepEqual(
    made.filter((call) => call.includes('seed-only')).map((call) => call.slice(call.indexOf(box.bundle) + box.bundle.length)),
    ['/core/server.key.new', '/core/signing.key.new'],
  );
});

test('a failed migration leaves the ledger stopped and says so', (t) => {
  const box = sandbox(t);
  const result = setup(box, { BROKEN: '1' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /ledger stays stopped/);
  assert.doesNotMatch(readFileSync(box.calls, 'utf8'), / up --detach core ledger$/m);
});

test('without the authorities, what exists is kept and nothing new is issued', (t) => {
  const box = sandbox(t);
  files(box);
  rmSync(box.authorities, { recursive: true });
  assert.equal(files(box).status, 0);
  rmSync(join(box.bundle, 'ledger/server.pem'), { force: true });
  const refused = files(box);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /the key of server-ca is not here/);
  assert.deepEqual(readdirSync(box.authorities), []);
});

test('setup builds once and then only starts what was built', (t) => {
  const box = sandbox(t);
  assert.equal(setup(box).status, 0);
  const images = readFileSync(join(box.bundle, 'images.env'), 'utf8');
  assert.match(images, /^CORE_IMAGE=sha256:/m);
  for (const name of ['core', 'ledger']) {
    const built = new RegExp(`^build -t magntre-${name}:([0-9a-f]{40,64}) https://github.com/magntre/${name}.git#\\1$`, 'm');
    assert.match(readFileSync(box.calls, 'utf8'), built);
  }
  writeFileSync(box.calls, '');
  assert.equal(setup(box).status, 0);
  assert.equal(readFileSync(join(box.bundle, 'images.env'), 'utf8'), images);
  assert.doesNotMatch(readFileSync(box.calls, 'utf8'), /^(build|pull) /m);
});

test('setup fails when the ledger does not register', (t) => {
  const result = setup(sandbox(t), { SILENT: '1' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /did not register/);
  assert.match(setup(sandbox(t), { UNREGISTERED: '1' }).stderr, /did not register/);
});

test('the back network has no way out, no port is published and nothing is pulled', (t) => {
  const compose = readFileSync(join(deploy, 'compose.yaml'), 'utf8');
  assert.match(compose, /^  back:\n    internal: true$/m);
  assert.doesNotMatch(compose, /ports:|network_mode: host/);
  assert.match(compose, /^x-offline: &offline\n  pull_policy: never$/m);
});

test('the database takes only TLS with MLKEM1024, and the platform containers are locked down', (t) => {
  const compose = readFileSync(join(deploy, 'compose.yaml'), 'utf8');
  const settings = [...compose.matchAll(/^      - (ssl\w*=.*)$/gm)].map(([, setting]) => setting);
  assert.deepEqual(settings, [
    'ssl=on',
    'ssl_cert_file=/etc/magntre-postgres/server.pem',
    'ssl_key_file=/etc/magntre-postgres/server.key',
    'ssl_min_protocol_version=TLSv1.3',
    'ssl_groups=MLKEM1024',
    'ssl_tls13_ciphers=TLS_AES_256_GCM_SHA384',
  ]);
  const box = sandbox(t);
  files(box);
  const access = readFileSync(join(box.bundle, 'postgres/pg_hba.conf'), 'utf8');
  assert.match(access, /^hostnossl +all +all +all +reject$/m);
  assert.doesNotMatch(access, /trust|^host /m);
  assert.match(compose, /^x-hardened: &hardened\n  read_only: true\n  cap_drop: \[ALL\]\n  security_opt: \["no-new-privileges:true"\]$/m);
  for (const name of ['core', 'migrate', 'ledger']) {
    assert.match(compose, new RegExp(`^  ${name}:\\n    <<: \\[\\*(service|offline), \\*hardened\\]$`, 'm'), name);
  }
  assert.match(compose, /^  postgres:\n    <<: \*service$/m);
  assert.deepEqual(compose.match(/^ +(networks|read_only|cap_drop|security_opt):/gm), [
    '  networks:',
    '  read_only:',
    '  cap_drop:',
    '  security_opt:',
  ]);
});

test('the images built are of full commit hashes', (t) => {
  const script = readFileSync(join(deploy, 'setup'), 'utf8');
  assert.match(script, /^CORE_COMMIT=[0-9a-f]{40}([0-9a-f]{24})?\nLEDGER_COMMIT=[0-9a-f]{40}([0-9a-f]{24})?$/m);
});

test('the database image is the one the tests run against', () => {
  const images = (path: string) => readFileSync(join(deploy, path), 'utf8').match(/postgres:\S+@sha256:[0-9a-f]{64}/g);
  const [installed, ...tested] = ['compose.yaml', '../compose.yaml', '../apps/connection-test/compose.yaml'].map(images);
  assert.equal(installed?.length, 1);
  assert.deepEqual(tested, [installed, installed]);
});
