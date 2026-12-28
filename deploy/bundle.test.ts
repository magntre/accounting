import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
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

const servedOpenssl = `#!/bin/sh
case $1 in
  x509) exec grep . ;;
  s_client) printf %s "\${SERVED-the certificate}" ;;
esac
`;

const fakeDocker = `#!/bin/sh
echo "$*" >> "$CALLS"
case "$*" in
  *" --no-deps migrate") [ "\${BROKEN:-}" != ledger ] || exit 1 ;;
  *" --no-deps accounting-migrate") echo "\${AFTER:-60}" > "$CALLS.applied"; [ "\${BROKEN:-}" != accounting ] || exit 1 ;;
  *schema_migrations*) [ -z "\${UNREADABLE:-}" ] || exit 1; cat "$CALLS.applied" 2> /dev/null || echo 60 ;;
  *" --no-deps books check") [ "\${BROKEN:-}" != check ] || exit 1 ;;
  *" postgres psql -XAtq "*) [ "\${BROKEN:-}" != listing ] || exit 1; printf '%s\\n' \${TENANTS-} ;;
  *" --no-deps books outbox check --tenant "?*) [ "\${BROKEN:-}" != waiting ] || exit 1 ;;
  *" --no-deps accounting books ledger-check --tenant "?*) [ "\${BROKEN:-}" != reading ] || exit 1 ;;
  "image inspect"* | "build "* | "pull "*) echo "sha256:$(printf %064d 1)" ;;
  *" --no-deps expiry") [ "\${BROKEN:-}" != certificates ] || exit 1 ;;
  *" exec -T postgres sh -c "*) for script; do :; done; PATH="\${0%/*}/served:$PATH" exec sh -c "$script" ;;
  *" ps --status running --services") [ "\${BROKEN:-}" != docker ] || exit 1; printf '%s\\n' \${RUNNING-postgres core ledger accounting-outbox accounting-feed accounting} ;;
  "inspect "*) echo 2026-01-01T00:00:00Z ;;
  *" ps -q ledger" | *" ps -q accounting-feed") echo ledger-container ;;
  *" logs "*)
    [ -n "\${SILENT:-}" ] || echo 'Ready: a usable key set'
    [ -n "\${SILENT:-}\${UNREGISTERED:-}" ] || echo 'accepted the registration'
    [ -n "\${UNSERVING:-}" ] || echo 'serving https://books.example'
    [ -n "\${DEAF:-}" ] || echo '{"event":"listening"}'
    [ -n "\${UNHEARD:-}" ] || echo '"msg":"target registered","caller":"accounting"'
    [ -n "\${IDLE:-}" ] || echo 'delivering what is pending for tenant' ;;
esac
`;

function sandbox(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'bundle-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bin = join(root, 'bin');
  mkdirSync(bin);
  for (const [name, script] of [['openssl', fakeOpenssl], ['docker', fakeDocker], ['git', '#!/bin/sh\n[ -z "${NOGIT:-}" ] && echo abc123\n']] as const) {
    writeFileSync(join(bin, name), script);
    chmodSync(join(bin, name), 0o755);
  }
  mkdirSync(join(bin, 'served'));
  writeFileSync(join(bin, 'served/openssl'), servedOpenssl, { mode: 0o755 });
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

function setup({ bundle, env }: Sandbox, extra: Record<string, string> = {}, directory = deploy) {
  return spawnSync('sh', [join(directory, 'setup')], {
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

test('the core is given the digest of each secret, and accounting one tenant of the ledger', (t) => {
  const box = sandbox(t);
  files(box);
  const read = (name: string) => readFileSync(join(box.bundle, name), 'utf8');
  const digest = (name: string) => createHash('sha384').update(read(name)).digest('base64url');
  const tenant = read('tenant').trim();
  assert.match(read('ledger/core.secret'), /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(read('accounting/core.secret'), read('ledger/core.secret'));
  assert.notEqual(read('accounting/web.core.secret'), read('accounting/core.secret'));
  assert.match(tenant, /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
  assert.deepEqual(JSON.parse(read('core/config.json')).targets[1], {
    name: 'accounting',
    address: 'accounting-feed:8443',
    registeredBy: 'accounting',
    scopes: ['accounting.bank_lines', 'accounting.invoices', 'accounting.payroll'],
  });
  assert.deepEqual(JSON.parse(read('core/config.json')).callers, [
    { name: 'ledger-service', secrets: [digest('ledger/core.secret')] },
    {
      name: 'accounting',
      secrets: [digest('accounting/core.secret')],
      grants: [
        { target: 'ledger', tenants: [tenant], scopes: ['ledger.read', 'ledger.post', 'ledger.accounts', 'ledger.ledgers'] },
      ],
    },
    {
      name: 'accounting-web',
      secrets: [digest('accounting/web.core.secret')],
      grants: [{ target: 'ledger', tenants: [tenant], scopes: ['ledger.read'] }],
    },
  ]);
});

test('an installation without accounting keeps its core config and is told what to add', (t) => {
  const box = sandbox(t);
  files(box);
  const config = join(box.bundle, 'core/config.json');
  chmodSync(config, 0o644);
  writeFileSync(config, '{ "callers": [] }');
  const refused = files(box);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /add this caller[^]*"name": "accounting"/);
  assert.match(refused.stderr, /add this target[^]*"registeredBy": "accounting"/);
  assert.equal(readFileSync(config, 'utf8'), '{ "callers": [] }');
  assert.match(refused.stderr, /for the web server[^]*"name": "accounting-web"[^]*"scopes": \["ledger\.read"\]/);
  const blocks = /add this caller[^\n]*\n([^]*?)setup: add this target[^]*?for the web server[^\n]*\n([^]*)$/.exec(refused.stderr)!;
  const caller = `${blocks[1]}, ${blocks[2]}`;
  writeFileSync(config, `{ "callers": [${caller}] }`);
  const half = files(box);
  assert.equal(half.status, 1);
  assert.doesNotMatch(half.stderr, /add this caller/);
  assert.match(half.stderr, /add this target/);
  writeFileSync(config, `{ "callers": [${caller}], "targets": [{ "scopes": ["accounting.bank_lines", "accounting.invoices"] }] }`);
  assert.match(files(box).stderr, /add this target[^]*"accounting\.payroll"/);
});

test('database rules for accounting are added to an existing file once', (t) => {
  const box = sandbox(t);
  files(box);
  const file = join(box.bundle, 'postgres/pg_hba.conf');
  const complete = readFileSync(file, 'utf8');
  chmodSync(file, 0o644);
  writeFileSync(file, complete.replace(/^hostssl +accounting +accounting_server .*\n/gm, ''));
  assert.equal(files(box).status, 0);
  assert.equal(files(box).status, 0);
  assert.equal(readFileSync(file, 'utf8'), complete);
  assert.deepEqual(complete.match(/^hostssl +accounting .*$/gm)?.map((line) => line.split(/ +/).slice(1)), [
    ['accounting', 'accounting_migrator', 'all', 'scram-sha-256'],
    ['accounting', 'accounting_server', 'all', 'scram-sha-256'],
  ]);
});

test('secrets and keys are readable only by their owner, certificates by all', (t) => {
  const box = sandbox(t);
  files(box);
  assert.match(readFileSync(join(box.bundle, 'accounting/authenticator.secret'), 'utf8'), /^k-[0-9a-f]{8} [A-Za-z0-9+/]{43}=\n$/);
  for (const [name, owner] of [
    ['core/signing.key', 65532],
    ['ledger/server.key', 1654],
    ['migrator/migrator.pgpass', 1654],
    ['postgres/server.key', 999],
    ['accounting/core.secret', 1000],
    ['accounting/web.core.secret', 1000],
    ['accounting/authenticator.secret', 1000],
    ['accounting/database.password', 1000],
    ['accounting-migrator/database.password', 1000],
  ] as const) {
    assert.equal(statSync(join(box.bundle, name)).uid, owner, name);
  }
  for (const [name, mode] of [
    ['ledger/core.secret', 0o400],
    ['ledger/server.key', 0o400],
    ['ledger/server.pgpass', 0o400],
    ['postgres/superuser.password', 0o400],
    ['accounting/database.password', 0o400],
    ['accounting-migrator/database.password', 0o400],
    ['accounting/core.secret', 0o400],
    ['accounting/web.core.secret', 0o400],
    ['accounting/authenticator.secret', 0o400],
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
  assert.equal(made.length, 8);
  for (const call of made) assert.match(call, / -algorithm ML-DSA-87 /);
  assert.deepEqual(
    made.filter((call) => call.includes('seed-only')).map((call) => call.slice(call.indexOf(box.bundle) + box.bundle.length)),
    ['/core/server.key.new', '/core/signing.key.new'],
  );
});

test('a failed step says what stays stopped, and a failure of accounting leaves the ledger running', (t) => {
  for (const [broken, message, ledgerStarts] of [
    ['ledger', /migrating the ledger's database failed; the ledger and accounting stay stopped/, false],
    ['accounting', /migrating accounting's database failed; accounting stays stopped/, true],
    ['check', /checking accounting's database failed; accounting stays stopped/, true],
  ] as const) {
    const box = sandbox(t);
    mkdirSync(box.bundle);
    writeFileSync(join(box.bundle, 'web.env'), '');
    const result = setup(box, { BROKEN: broken });
    assert.equal(result.status, 1);
    assert.match(result.stderr, message);
    const calls = readFileSync(box.calls, 'utf8');
    assert.equal(/ up --detach --force-recreate core ledger$/m.test(calls), ledgerStarts, broken);
    assert.doesNotMatch(calls, / up --detach accounting$/m);
  }
});

test('a failed update says whether the old version still starts, and keeps its images', (t) => {
  const box = sandbox(t);
  mkdirSync(box.bundle);
  writeFileSync(join(box.bundle, 'web.env'), '');
  const images = join(box.bundle, 'images.env');
  const first = setup(box, { BROKEN: 'accounting' });
  assert.doesNotMatch(first.stderr, /old version|dump/);
  assert.equal(setup(box).status, 0);
  const old = readFileSync(images, 'utf8').replace(/^ACCOUNTING_IMAGE=.*$/m, 'ACCOUNTING_IMAGE=sha256:old');
  writeFileSync(images, old);
  writeFileSync(box.calls, '');
  const unchanged = setup(box, { BROKEN: 'accounting', MAGNTRE_WEB_PORT: '9443' }).stderr;
  assert.doesNotMatch(readFileSync(box.calls, 'utf8'), / up --detach .*accounting/m, 'setup starts nothing by itself');
  assert.match(unchanged, /have a dump of both databases first/);
  const home = box.bundle;
  assert.ok(
    unchanged.includes(
      `nothing was changed, start the old version with:\ncp -p '${images}.previous' '${images}' && ` +
        `MAGNTRE_HOME='${home}' MAGNTRE_CA='${home}/ca' MAGNTRE_WEB_PORT='9443' docker compose -p 'magntre' --env-file '${home}/web.env' ` +
        `--env-file '${images}' -f '${join(deploy, 'compose.yaml')}' ` +
        'up --detach --no-deps accounting-outbox accounting-feed accounting\n',
    ),
    unchanged,
  );
  for (const attempt of [1, 2]) {
    const changed = setup(box, { BROKEN: 'check', AFTER: '69' }).stderr;
    assert.match(changed, /9 migrations were applied, the old version will not start/, `attempt ${attempt}`);
    assert.doesNotMatch(changed, /start the old version with/);
  }
  assert.equal(readFileSync(`${images}.previous`, 'utf8'), old);
  assert.equal(setup(box).status, 0);
  assert.ok(!existsSync(join(box.bundle, 'update.unfinished')));
  const unreadable = setup(box, { BROKEN: 'accounting', UNREADABLE: '1' }).stderr;
  assert.match(unreadable, /cannot tell whether a migration was applied/);
  const readableAgain = setup(box, { BROKEN: 'accounting' }).stderr;
  assert.match(readableAgain, /cannot tell whether a migration was applied/, 'a count read too late is not trusted');
  assert.equal(setup(box).status, 0);
  assert.match(setup(box, { BROKEN: 'accounting', AFTER: '50' }).stderr, /cannot tell whether a migration was applied/);
  assert.doesNotMatch(setup(box, { BROKEN: 'ledger' }).stderr, /old version|restore the dumps/);
  for (const name of ['CORE', 'LEDGER']) {
    assert.equal(setup(box).status, 0);
    const older = readFileSync(images, 'utf8').replace(new RegExp(`^${name}_COMMIT=.*$`, 'm'), `${name}_COMMIT=older`);
    writeFileSync(images, older);
    const moved = setup(box, { BROKEN: 'accounting' }).stderr;
    assert.match(moved, /the core or the ledger was updated too/, name);
    assert.doesNotMatch(moved, /start the old version with/);
  }
  assert.equal(setup(box).status, 0);
  rmSync(join(box.bundle, 'web.env'));
  const without = setup(box, { BROKEN: 'accounting' }).stderr;
  assert.match(without, / up --detach --no-deps accounting-outbox accounting-feed$/m);
  assert.doesNotMatch(without, /web\.env/);
});

test('the web server is started only where web.env exists', (t) => {
  const box = sandbox(t);
  assert.match(setup(box).stdout, /web server is not started/);
  assert.doesNotMatch(readFileSync(box.calls, 'utf8'), / up --detach accounting$/m);
  writeFileSync(join(box.bundle, 'web.env'), 'ACCOUNTING_WEB_ORIGIN=https://books.example\n');
  assert.equal(setup(box).status, 0);
  assert.match(readFileSync(box.calls, 'utf8'), / --env-file \S+web\.env up --detach accounting$/m);
  assert.match(setup(box, { UNSERVING: '1' }).stderr, /web server did not start/);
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

test('setup builds the core and the ledger once, and accounting every time', (t) => {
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
  assert.doesNotMatch(readFileSync(box.calls, 'utf8'), /^pull |^build -t magntre-(core|ledger):/m);
  assert.match(readFileSync(box.calls, 'utf8'), /^build -t magntre-accounting:magntre -f \S+apps\/accounting\/Dockerfile --build-arg ACCOUNTING_COMMIT=abc123 /m);
  writeFileSync(box.calls, '');
  const nameless = setup(box, { MAGNTRE_PROJECT: 'second', NOGIT: '1' });
  assert.equal(nameless.status, 0);
  assert.match(nameless.stderr, /exports will not record it/);
  assert.match(readFileSync(box.calls, 'utf8'), /^build -t magntre-accounting:second .* ACCOUNTING_COMMIT= /m);
});

test('setup makes what containers mount from an owner-only checkout readable', (t) => {
  const box = sandbox(t);
  const copy = join(box.bundle, '../checkout/deploy');
  cpSync(deploy, copy, { recursive: true });
  const mounted = ['files.sh', 'certificates.sh', 'expiry.sh', 'database', 'database/ledger.sql'].map((name) => join(copy, name));
  for (const path of mounted) chmodSync(path, statSync(path).mode & 0o700);
  assert.equal(setup(box, {}, copy).status, 0);
  for (const path of mounted) assert.ok(statSync(path).mode & 0o004, path);
});

test('setup fails when the ledger does not register', (t) => {
  const result = setup(sandbox(t), { SILENT: '1' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /did not register/);
  assert.match(setup(sandbox(t), { UNREGISTERED: '1' }).stderr, /did not register/);
  assert.match(setup(sandbox(t), { IDLE: '1' }).stderr, /delivery to the ledger did not start/);
  for (const silent of [{ DEAF: '1' }, { UNHEARD: '1' }] as Record<string, string>[]) {
    assert.match(setup(sandbox(t), silent).stderr, /bank feed listener did not register/);
  }
});

test('only the web server is published, on this host unless told otherwise, and nothing is pulled', () => {
  const compose = readFileSync(join(deploy, 'compose.yaml'), 'utf8');
  assert.match(compose, /^  back:\n    internal: true$/m);
  assert.doesNotMatch(compose, /network_mode: host/);
  assert.equal(compose.match(/ports:/g)?.length, 1);
  assert.match(compose, /^      - "\$\{MAGNTRE_WEB_ADDRESS:-127\.0\.0\.1\}:\$\{MAGNTRE_WEB_PORT:-443\}:8443"$/m);
  const web = /^  accounting:\n(?: {4}.*\n)+/m.exec(compose)?.[0] ?? '';
  assert.match(web, /^    ports:$/m);
  assert.match(web, /^    networks: \[back, front\]$/m);
  assert.equal(compose.match(/front/g)?.length, 2);
  assert.deepEqual(web.match(/(?<=\/)[\w.-]+(?=:\/(?:pki|web)\b)/g), [
    'database.password',
    'database-ca.pem',
    'web.core.secret',
    'authenticator.secret',
    'core-ca.pem',
    'server-ca.pem',
    'web',
  ]);
  assert.match(web, /^      <<: \[\*books, \*ledger-calls\]\n      ACCOUNTING_LEDGER_ACCESS: read$/m);
  assert.match(web, /\/accounting\/web\.core\.secret:\/pki\/core\.secret:ro$/m);
  assert.doesNotMatch(web, /\/accounting\/core\.secret/);
  assert.match(web, /^      ACCOUNTING_AUTHENTICATOR_KEY_FILE: \/pki\/authenticator\.secret$/m);
  assert.match(web, /\/accounting\/authenticator\.secret:\/pki\/authenticator\.secret:ro$/m);
  assert.equal(compose.match(/authenticator\.secret/g)?.length, 3);
  assert.match(compose, /^x-offline: &offline\n  pull_policy: never$/m);
});

test('a service of its own sends to the ledger, and the web settings reach the web server and the commands', () => {
  const compose = readFileSync(join(deploy, 'compose.yaml'), 'utf8');
  const service = (name: string) => new RegExp(`^  ${name}:\\n(?: {4}.*\\n)+`, 'm').exec(compose)?.[0] ?? '';
  const outbox = service('accounting-outbox');
  assert.match(outbox, /command: \["outbox", "run", "--tenant-file", "\/tenant"\]/);
  assert.match(outbox, /<<: \[\*books, \*ledger-calls\]/);
  assert.match(outbox, /\/tenant:\/tenant:ro$/m);
  assert.doesNotMatch(outbox, /ports:|networks:/);
  assert.match(compose, /^x-web-settings: &web-settings\n  - path: \$\{MAGNTRE_HOME:\?\}\/web\.env\n    required: false$/m);
  for (const name of ['accounting', 'books']) assert.match(service(name), /^    env_file: \*web-settings$/m, name);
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
  for (const [name, base] of [['accounting-migrate', 'offline'], ['books', 'offline'], ['accounting-feed', 'service'], ['accounting-outbox', 'service'], ['accounting', 'service']]) {
    assert.match(compose, new RegExp(`^  ${name}:\\n    <<: \\[\\*${base}, \\*hardened, \\*accounting\\]$`, 'm'), name);
  }
  assert.match(compose, /^  postgres:\n    <<: \*service$/m);
  const expiry = compose.slice(compose.indexOf('\n  expiry:'), compose.indexOf('\n  postgres:'));
  for (const line of ['<<: *hardened', 'user: "65534:0"', 'network_mode: none', '- ${MAGNTRE_HOME:?}:/bundle:ro']) {
    assert.ok(expiry.includes(`    ${line}\n`), line);
  }
  const lasting = [...compose.matchAll(/^  ([\w-]+):\n    <<: (?:\*service|\[\*service\b)/gm)].map((match) => match[1]);
  const checked = readFileSync(join(deploy, 'check'), 'utf8').match(/services="[^\n]*/g)?.join(' ') ?? '';
  assert.equal(lasting.length, 6);
  for (const name of lasting) {
    assert.match(checked, new RegExp(`[" ]${name}[" ]`), name);
  }
  assert.deepEqual(compose.match(/^ +(networks|read_only|cap_drop|security_opt):/gm), [
    '  networks:',
    '  read_only:',
    '  cap_drop:',
    '  security_opt:',
    '    networks:',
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

function check({ bundle, env }: Sandbox, extra: Record<string, string> = {}) {
  return spawnSync('sh', [join(deploy, 'check')], {
    env: { ...env, MAGNTRE_HOME: bundle, ...extra },
    encoding: 'utf8',
    timeout: 30_000,
  });
}

test('check is quiet about a healthy installation, and names whatever needs attention', (t) => {
  const box = sandbox(t);
  assert.match(check(box).stderr, /run setup first/);
  assert.equal(setup(box).status, 0);
  writeFileSync(join(box.bundle, 'tenant'), '00000000-0000-4000-8000-000000000000\n');
  const healthy = check(box, {
    RUNNING: 'postgres core ledger accounting-outbox accounting-feed',
    TENANTS: '00000000-0000-4000-8000-000000000000',
  });
  assert.equal(healthy.status, 0, healthy.stderr);
  assert.equal(healthy.stdout, 'check: nothing needs attention\n');
  writeFileSync(join(box.bundle, 'web.env'), '');
  mkdirSync(join(box.bundle, 'web'));
  writeFileSync(join(box.bundle, 'web/server.pem'), 'the certificate\n');
  const served = check(box);
  assert.equal(served.status, 0, served.stderr);
  for (const [extra, message] of [
    [{ BROKEN: 'certificates' }, /the certificates did not pass/],
    [{ SERVED: 'an older certificate' }, /does not serve the certificate in web\/server\.pem/],
    [{ SERVED: '' }, /does not serve the certificate in web\/server\.pem/],
    [{ BROKEN: 'check' }, /accounting's database did not pass its check/],
    [{ RUNNING: 'postgres core ledger accounting-outbox accounting-feed' }, /accounting is not running/],
    [{ RUNNING: 'postgres core ledger accounting-outbox accounting' }, /accounting-feed is not running/],
    [{ RUNNING: 'postgres core ledger accounting-feed accounting' }, /accounting-outbox is not running/],
    [{ BROKEN: 'waiting' }, /postings wait too long for the ledger/],
    [{ BROKEN: 'reading' }, /the web server cannot read the ledger/],
    [{ TENANTS: '00000000-0000-4000-8000-000000000000 11111111-1111-4111-8111-111111111111' }, /tenant 11111111-1111-4111-8111-111111111111 has books here/],
    [{ BROKEN: 'listing' }, /the businesses in accounting's database could not be listed/],
    [{ RUNNING: '' }, /ledger is not running/],
    [{ BROKEN: 'docker' }, /docker compose does not answer, so nothing was checked/],
  ] as const) {
    const result = check(box, extra);
    assert.equal(result.status, 1);
    assert.match(result.stderr, message);
    assert.equal(result.stdout, '');
  }
});

test('a certificate that ends within 30 days or cannot be read is named', (t) => {
  const box = sandbox(t);
  mkdirSync(join(box.bundle, 'ledger'), { recursive: true });
  const expiry = (tools = '') =>
    spawnSync('sh', [join(deploy, 'expiry.sh')], {
      env: { PATH: `${tools}/usr/bin:/bin`, BUNDLE: box.bundle },
      encoding: 'utf8',
    });
  const certificate = (name: string, days: number) => {
    const args = `req -x509 -newkey ed25519 -nodes -subj /CN=test -days ${days} -keyout ${name}.key -out ${name}.pem`;
    assert.equal(spawnSync('/usr/bin/openssl', args.split(' '), { cwd: join(box.bundle, 'ledger') }).status, 0);
  };
  assert.match(expiry().stderr, /no certificate found/);
  certificate('lasting', 31);
  assert.equal(expiry().status, 0, expiry().stderr);
  certificate('ending', 29);
  const sign = 'x509 -req -in ended.csr -signkey lasting.key -not_before 20200101000000Z -not_after 20200102000000Z -out ended.pem';
  const request = 'req -new -key lasting.key -subj /CN=test -out ended.csr';
  for (const args of [request, sign]) {
    assert.equal(spawnSync('/usr/bin/openssl', args.split(' '), { cwd: join(box.bundle, 'ledger') }).status, 0, args);
  }
  mkdirSync(join(box.bundle, 'ca'));
  writeFileSync(join(box.bundle, 'ca/private.pem'), 'not looked at');
  writeFileSync(join(box.bundle, 'ledger/broken.pem'), 'not a certificate');
  const result = expiry();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /ledger\/ending\.pem expires within 30 days, notAfter=.+GMT$/m);
  assert.match(result.stderr, /ledger\/broken\.pem cannot be read/);
  assert.match(result.stderr, /ledger\/ended\.pem has expired, notAfter=/);
  assert.doesNotMatch(result.stderr, /lasting|private/);
  const tools = join(box.bundle, 'tools');
  mkdirSync(tools);
  writeFileSync(join(tools, 'find'), '#!/bin/sh\n/usr/bin/find "$@"\nexit 1\n', { mode: 0o755 });
  assert.match(expiry(`${tools}:`).stderr, /not every directory of the installation can be searched/);
});

test('the database is set to log no bound value and no failed statement', () => {
  const compose = readFileSync(join(deploy, 'compose.yaml'), 'utf8');
  const settings = [...compose.matchAll(/^      - -c\n      - (log_\w+=.*)$/gm)].map(([, setting]) => setting);
  assert.deepEqual(settings, [
    'log_statement=none',
    'log_min_error_statement=panic',
    'log_error_verbosity=terse',
    'log_min_duration_statement=500ms',
    'log_parameter_max_length=0',
    'log_parameter_max_length_on_error=0',
  ]);
});
