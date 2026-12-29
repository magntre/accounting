import { createHash, randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:https';
import type { IncomingHttpHeaders } from 'node:http';
import { connect as dial, type Socket } from 'node:net';
import { setImmediate } from 'node:timers/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect } from 'node:tls';
import { RequestMethod } from '@nestjs/common';
import { ModulesContainer } from '@nestjs/core';
import 'reflect-metadata';
import test, { after, before } from 'node:test';
import { shownPermissions } from '../../../../libs/api/src/routes.ts';
import { certificate } from '../../../../libs/platform/src/test-certificates.ts';
import { readKeys, seal } from '../../../../libs/signin/src/seal.ts';
import { stepAt, totpCode } from '../../../../libs/signin/src/totp.ts';
import { proxySettings } from '../../../../libs/signin/src/web/client.ts';
import { asTheLedger } from '../ledger-refusals.ts';

const built = (file: string) => import(new URL(`../../../../dist/apps/accounting/src/${file}`, import.meta.url).href);

const directory = mkdtempSync(join(tmpdir(), 'web-'));
const authority = certificate('ca', 'ec');
const leaf = certificate('localhost', 'ec', authority);
writeFileSync(join(directory, 'cert.pem'), leaf.cert);
writeFileSync(join(directory, 'key.pem'), leaf.key);
mkdirSync(join(directory, 'public'));
writeFileSync(join(directory, 'public', 'index.html'), '<app-root ngCspNonce="__CSP_NONCE__"></app-root>');
writeFileSync(join(directory, 'public', 'main-ABCDEF12.js'), 'run()');
writeFileSync(join(directory, 'public', 'main-ABCDEF12.js.br'), 'packed');
writeFileSync(join(directory, 'public', 'main-ABCDEF12.js.gz'), 'zipped');
mkdirSync(join(directory, 'public', 'api'));
writeFileSync(join(directory, 'public', 'api', 'answer.js.br'), 'packed');

const tenant = '6f1c9e2a-3b4d-4c5e-8f90-123456789abc';
const user = '7a2d0f3b-4c5e-4d6f-9a01-23456789abcd';
const signedIn = { cookie: `__Host-session=${'a'.repeat(43)}` };
let lookups = 0;
const writes: string[] = [];
const recorded: unknown[][] = [];
const asked: unknown[] = [];
const counted: unknown[] = [];
const accounts = [
  { id: 'a1', code: '100', name: 'Bank', type: 'asset', role: null },
  { id: 'a2', code: 'OPENING', name: 'Opening', type: 'equity', role: 'opening_balances', reserved: true },
];
const bankAccount = {
  id: '8b3e1a4c-5d6f-4e70-9b12-3456789abcde',
  code: '100',
  label: 'Everyday',
  currency: 'NZD',
  firstDate: '2026-04-01',
  kind: 'term',
};
const bankMapping = { date: { column: 'Date', format: 'DD/MM/YYYY' }, amount: 'Amount', description: ['Payee'] };
const bankLine = {
  id: '9c4f2b5d-6e70-4f81-ac23-456789abcdef',
  date: '2026-04-02',
  amount: '-1250',
  currency: 'NZD',
  description: 'Rent',
  excluded: 'twice',
  held: true,
  coding: 'booked',
};
const rate = { currency: 'USD', date: '2026-04-02', quoted: '1.6', quote: 'home_per_foreign', source: 'typed', number: 1 };
const attached = { id: 'c0000000-0000-4000-8000-000000000001', name: 'bill.pdf', type: 'application/pdf', bytes: 8, addedAt: '2026-04-02T00:00:00.000Z' };
let inserted: unknown[] = [];
let late: { id: string }[] = [];
const connection = {
  id: 'ab'.repeat(32),
  client: 'https://assistant.example/client',
  user: 'Sam',
  resources: { books: 'books.reports books.bank' },
  issued: 1_000,
  ends: new Date('2026-07-01T00:00:00Z'),
};
const presented = 'as-allowed';
const reportsOnly = 'for-reports';
let disabled = false;
function issued(digest: Buffer, kind: string) {
  const token = (scope: string) => ({ grantId: 'grant', aud: 'https://localhost/api/mcp', scope });
  const all: [string, object][] = kind === 'Grant' ? [['grant', {}]] : [[presented, token('books.reports books.bank')], [reportsOnly, token('books.reports')]];
  const found = all.find(([id]) => createHash('sha256').update(id).digest().equals(digest));
  if (!found) return [];
  const [, held] = found;
  const data = { ...held, kind, accountId: `${tenant}.${user}`, clientId: connection.client, iat: 1, exp: 4_000_000_000 };
  return [{ tenant, data, used: false }];
}

const client = {
  query: async (text: string, values?: unknown[]) => {
    if (text.startsWith('SELECT tenant_id AS tenant, data')) return { rows: issued(values![0] as Buffer, values![1] as string) };
    if (text.startsWith('SELECT role FROM users')) return { rows: disabled ? [] : [{ role: 'owner' }] };
    if (text.startsWith('SELECT encode(g.grant_sha256')) return { rows: values![4] && values![4] !== connection.id ? [] : [{ ...connection }] };
    if (text.startsWith('DELETE FROM assistant_tokens')) return { rows: [{ user }], rowCount: 1 };
    if (text.startsWith('SELECT id FROM assistant_clients')) return { rows: [{ id: bankAccount.id }] };
    if (text.startsWith('SELECT tenant_id FROM sessions')) return { rows: [{ tenant_id: tenant }] };
    if (text.startsWith('SELECT u.id, u.source')) return { rows: [] };
    if (text.startsWith('SELECT u.id')) return { rows: [{ user, name: 'Sam', role: 'owner', live: true }] };
    if (text.startsWith('SELECT sealed')) return { rows: authenticator ? [authenticator] : [] };
    if (text.startsWith('UPDATE sessions SET wrong_codes')) return { rows: [{ wrong_codes: 1 }] };
    if (text.startsWith('SELECT time_zone')) return { rows: [{ zone: 'UTC' }] };
    if (text.startsWith('SELECT a.sealed')) return { rows: [{ enrolled: true, linked: false, unlocked, wait: null }] };
    if (text.startsWith('SELECT count(*)::integer AS count, max(e.at)')) return { rows: [{ count: 2, last: new Date(0) }] };
    if (text.includes(' AS first FROM ')) return { rows: [{ first: null }] };
    if (text.startsWith('SELECT ends_on') || text.startsWith('SELECT p.id, p.posting_date')) return { rows: [] };
    if (text.startsWith('SELECT max(v.year_to)')) return { rows: [{ day: '2025-03-31' }] };
    if (text.startsWith('SELECT name FROM books')) return { rows: [{ name: 'Example Trading' }] };
    if (text.startsWith('SELECT country')) return { rows: [{ country: 'NZ', currency: 'NZD', timeZone: 'UTC', businessName: 'Example Trading' }] };
    if (text.startsWith('SELECT id, code')) return { rows: accounts };
    if (text.startsWith('WITH mine')) return { rows: late };
    if (text.includes('AS taken')) {
      const chart = { id: bankAccount.id, type: 'asset', role: null, currency: 'NZD', opened: '2026-03-31', shared: null, taken: false };
      return { rows: values?.[1] === '100' ? [chart] : [] };
    }
    if (text.startsWith('SELECT x.id')) return { rows: [{ ...bankAccount, mapping: bankMapping, timeZone: 'UTC' }] };
    if (text.startsWith('SELECT FROM bank_accounts')) return { rows: values?.[1] === bankAccount.id ? [{}] : [] };
    if (text.startsWith('SELECT bank_account_id AS account FROM bank_lines')) {
      return { rows: values?.[1] === bankLine.id ? [{ account: bankAccount.id }] : [] };
    }
    if (text.startsWith('SELECT d.id, d.kind, d.number')) return { rows: [] };
    if (text.startsWith('SELECT l.id')) return { rows: [bankLine] };
    if (text.startsWith('SELECT l.bank_account_id AS account,')) return { rows: [{ open: 4, held: 1 }] };
    if (text.startsWith('SELECT 1 FROM books')) return { rows: [] };
    if (text.startsWith('SELECT FROM documents')) asked.push([/kind = '(\w+)'/.exec(text)![1]]);
    if (text.startsWith('SELECT coalesce(sum(size)')) return { rows: [{ held: '900' }] };
    if (text.startsWith('SELECT id FROM files')) return { rows: [] };
    if (text.startsWith('SELECT FROM bank_lines')) return { rows: [], rowCount: values?.[1] === bankLine.id ? 1 : 0 };
    if (text.startsWith('SELECT f.id')) return { rows: [{ ...attached, addedAt: new Date(attached.addedAt) }] };
    if (text.startsWith('SELECT name, media_type')) return { rows: [{ name: "a 'b'.pdf", type: 'application/pdf', bytes: 8 }] };
    if (text.startsWith('SELECT substring')) return { rows: [{ part: Buffer.from('%PDF-1.7') }] };
    if (text.startsWith('SELECT r.id, r.pay_date')) return (counted.push(values![0]), { rows: [{ id: 'week-27', payDate: '2026-07-08', lines: 0 }] });
    if (text.includes('SELECT c.root')) return { rows: [{ root: 'week-27', id: 'week-27', lines: 1, posting: { state: 'pending', sent: false }, reversal: null }] };
    if (text.includes('FROM later r')) return { rows: [], rowCount: 0 };
    if (text.startsWith('SELECT count(*)::int AS count FROM postings')) return (counted.push(values), { rows: [{ count: 3 }] });
    if (text.startsWith('SELECT DISTINCT ON (rate_date)')) return (asked.push(values!.slice(1, 3)), { rows: [rate] });
    if (text.startsWith('SELECT DISTINCT ON (currency')) return { rows: [rate] };
    if (text.startsWith('INSERT INTO files') || text.startsWith('INSERT INTO bill_drafts')) inserted = values!;
    if (text.startsWith('INSERT INTO events')) recorded.push(values!);
    if (text.startsWith('INSERT INTO') || text.startsWith('SELECT pg_advisory')) writes.push(text.split(' ', 3).join(' '));
    return { rows: [], rowCount: 1 };
  },
};

let reachable = true;
let unlocked: Date | null = null;
let authenticator: object | undefined;
const database = {
  withLookup: async (_key: string, work: (given: typeof client) => unknown) => {
    lookups += 1;
    return work(client);
  },
  withTenant: async (_tenant: string, work: (given: typeof client) => unknown) => work(client),
  read: async () => {
    if (!reachable) throw Object.assign(new Error('password authentication failed'), { code: '28P01' });
  },
};
const lines: string[] = [];
let logged = () => {};
let permissionKey: string;
let start: (given: object, ledger?: object, delivers?: boolean, changed?: { assistants?: object; authenticatorKeys?: object; jsonBytes?: number; tenant?: string; connectionsPerAddress?: number; apiPerAddress?: number; proxies?: object; requestSeconds?: number; fileQuotaBytes?: number; apiPerSession?: number }) => Promise<typeof web>;
let web: {
  app: { get: (token: unknown) => ModulesContainer; getHttpServer: () => { requestTimeout: number; headersTimeout: number; maxConnections: number } };
  port: number;
  close: () => Promise<void>;
};

before(async () => {
  const serve = await built('web/serve.js');
  const { webSettings } = await built('web/settings.js');
  ({ permissionKey } = await built('web/permissions.js'));
  const settings = webSettings({
    ACCOUNTING_WEB_CERT: join(directory, 'cert.pem'),
    ACCOUNTING_WEB_KEY: join(directory, 'key.pem'),
    ACCOUNTING_WEB_LISTEN: '127.0.0.1:0',
    ACCOUNTING_WEB_ORIGIN: 'https://localhost',
    ACCOUNTING_WEB_ROOT: join(directory, 'public'),
    ACCOUNTING_WEB_JSON_BYTES: '128',
    ACCOUNTING_WEB_SIGNIN_PER_ADDRESS: '3',
    ACCOUNTING_WEB_API_PER_SESSION: '2',
  });
  const log = (line: string) => {
    lines.push(line);
    logged();
  };
  start = (given, ledger, delivers, changed) =>
    serve.startWeb({ ...settings, tenant: null, ...changed }, given, log, { now: () => 0, ledger, delivers });
  web = await start(database);
});

after(async () => {
  await web.close();
  rmSync(directory, { recursive: true });
});

type Answer = { status: number; headers: IncomingHttpHeaders; body: string };

function send(method: string, path: string, headers: Record<string, string> = {}, body?: string | Buffer): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const options = { host: '127.0.0.1', port: web.port, servername: 'localhost', ca: authority.cert, agent: false };
    const sent = request({ ...options, method, path, headers: { host: 'localhost', ...headers } }, (response) => {
      let text = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => (text += chunk));
      response.on('end', () => resolve({ status: response.statusCode ?? 0, headers: response.headers, body: text }));
    });
    sent.on('error', reject);
    sent.end(body);
  });
}

async function lineWith(status: number | string): Promise<{ address?: string; route: string; status: number | string; code?: string; cause?: string }> {
  for (;;) {
    const found = lines.map((line) => JSON.parse(line)).find((line) => line.status === status);
    if (found) return found;
    await new Promise<void>((resolve) => (logged = resolve));
  }
}

async function addressed(count: number): Promise<unknown[]> {
  for (;;) {
    const failed = lines.map((line) => JSON.parse(line)).filter((line) => line.code);
    if (failed.length >= count) return failed.map(({ code, address }) => [code, address]);
    await new Promise<void>((resolve) => (logged = resolve));
  }
}

const json = { origin: 'https://localhost', 'content-type': 'application/json' };
const codeOf = (answer: Answer) => [answer.status, JSON.parse(answer.body).error.code];

function routes(): { method: string; path: string; handler: { name: string }; type: object }[] {
  const controllers = [...web.app.get(ModulesContainer).values()].flatMap((module) => [...module.controllers.values()]);
  return controllers.flatMap(({ metatype }) => {
    const { prototype } = metatype as { prototype: Record<string, object> };
    return Object.getOwnPropertyNames(prototype)
      .filter((name) => name !== 'constructor' && Reflect.hasMetadata('path', prototype[name]))
      .map((name) => {
        const parts = [Reflect.getMetadata('path', metatype as object), Reflect.getMetadata('path', prototype[name])];
        const method = RequestMethod[Reflect.getMetadata('method', prototype[name]) as number];
        const path = `/${parts.join('/')}`.replace(/\/+/g, '/').replace(/(.)\/$/, '$1');
        return { method, path, handler: prototype[name] as unknown as { name: string }, type: metatype as object };
      });
  });
}

test('every route is listed with its permission', () => {
  const listed = routes().map(({ method, path, handler }) => [
    `${method} ${path}`,
    Reflect.getMetadata(permissionKey, handler),
  ]);
  assert.deepEqual(listed, [
    ['GET /healthz', 'public'],
    ['GET /api/signin/providers', 'public'],
    ['POST /api/signin', 'public'],
    ['GET /auth/callback', 'public'],
    ['GET /api/session', 'session'],
    ['DELETE /api/session', 'session'],
    ['GET /api/session/authenticator', 'authenticator.read'],
    ['POST /api/session/authenticator/enrol', 'authenticator.enrol'],
    ['POST /api/session/authenticator/confirm', 'authenticator.confirm'],
    ['POST /api/session/authenticator/seen', 'authenticator.dismiss'],
    ['POST /api/session/unlock', 'journals.unlock'],
    ['DELETE /api/session/unlock', 'journals.lock'],
    ['GET /api/assistants/requests/:request', 'public'],
    ['GET /api/assistants/requests/:request/details', 'assistants.allow'],
    ['POST /api/assistants/requests/:request/allow', 'assistants.allow'],
    ['POST /api/assistants/requests/:request/cancel', 'assistants.allow'],
    ['GET /api/assistants/connections', 'assistants.read'],
    ['POST /api/assistants/connections/:id/allow', 'assistants.allow'],
    ['POST /api/assistants/connections/:id/keep', 'assistants.allow'],
    ['DELETE /api/assistants/connections/:id', 'assistants.withdraw'],
    ['POST /api/business-name', 'books.name.update'],
    ['GET /api/balance-date', 'books.balance_date.update'],
    ['POST /api/balance-date/plan', 'books.balance_date.update'],
    ['POST /api/balance-date', 'books.balance_date.update'],
    ['POST /api/balance-date/approval', 'books.balance_date.update'],
    ['POST /api/balance-date/take-back', 'books.balance_date.update'],
    ['GET /api/accounts', 'accounts.read'],
    ['POST /api/accounts/use', 'accounts.import'],
    ['GET /api/accounts/roles', 'accounts.read'],
    ['POST /api/accounts/roles', 'accounts.roles.update'],
    ['POST /api/accounts/import', 'accounts.import'],
    ['POST /api/accounts/offer', 'accounts.import'],
    ['POST /api/accounts/add', 'accounts.import'],
    ['POST /api/accounts/change', 'accounts.import'],
    ['POST /api/accounts/starter', 'accounts.import'],
    ['GET /api/opening', 'opening.read'],
    ['POST /api/opening/gst', 'opening.book'],
    ['POST /api/opening/gst/undo', 'opening.book'],
    ['GET /api/postings/waiting', 'postings.read'],
    ['POST /api/opening', 'opening.book'],
    ['GET /api/opening/items', 'opening.items.read'],
    ['POST /api/opening/items', 'opening.items.add'],
    ['DELETE /api/opening/items/:id', 'opening.items.remove'],
    ['GET /api/opening/correction', 'opening.book'],
    ['POST /api/opening/correction', 'opening.book'],
    ['GET /api/books/closes', 'books.closes.read'],
    ['POST /api/books/closes/plan', 'books.close'],
    ['POST /api/books/closes', 'books.close'],
    ['POST /api/books/closes/reopen', 'books.close'],
    ['GET /api/bank/accounts', 'bank.read'],
    ['GET /api/bank/accounts/:id/lines', 'bank.read'],
    ['GET /api/bank/lines/:line/held', 'bank.held.read'],
    ['POST /api/bank/lines/:line/held', 'bank.held.decide'],
    ['POST /api/bank/accounts/:id/uploads', 'bank.file.import'],
    ['GET /api/bank/balances', 'bank.read'],
    ['POST /api/bank/accounts', 'bank.accounts.add'],
    ['GET /api/bank/accounts/:id/mapping', 'bank.read'],
    ['POST /api/bank/accounts/:id/mapping', 'bank.accounts.change'],
    ['POST /api/bank/accounts/:id/owing', 'bank.accounts.change'],
    ['GET /api/bank/accounts/:id/uploads', 'bank.read'],
    ['POST /api/bank/uploads/:upload/remove', 'bank.file.remove'],
    ['POST /api/bank/lines/:line/excluded', 'bank.lines.exclude'],
    ['GET /api/bank/transfers/waiting', 'bank.coding.read'],
    ['GET /api/bank/lines/:line/choices', 'bank.coding.read'],
    ['GET /api/bank/lines/:line/conversion/sides', 'bank.coding.read'],
    ['POST /api/bank/lines/:line/conversion/plan', 'bank.coding.plan'],
    ['POST /api/bank/lines/:line/conversion', 'bank.coding.save'],
    ['POST /api/bank/lines/:line/coding/plan', 'bank.coding.plan'],
    ['POST /api/bank/lines/:line/coding/proposal', 'bank.coding.prepare'],
    ['POST /api/bank/lines/:line/conversion/proposal', 'bank.coding.prepare'],
    ['GET /api/proposals', 'bank.coding.save'],
    ['POST /api/proposals/:proposal/confirm', 'bank.coding.save'],
    ['POST /api/proposals/:proposal/reject', 'bank.coding.save'],
    ['POST /api/bank/lines/:line/coding', 'bank.coding.save'],
    ['POST /api/bank/lines/:line/coding/undo', 'bank.coding.undo'],
    ['GET /api/bank/lines/:line/coding', 'bank.coding.read'],
    ['GET /api/reports/compare', 'reports.compare.read'],
    ['POST /api/reports/compare/matching', 'reports.compare.matching.save'],
    ['GET /api/reports/compare/gst-return', 'tax.returns.read'],
    ['POST /api/reports/compare/gst-return', 'tax.returns.read'],
    ['POST /api/reports/compare', 'reports.compare.run'],
    ['POST /api/reports/compare/entries', 'reports.compare.run'],
    ['GET /api/assets', 'assets.read'],
    ['POST /api/assets', 'assets.update'],
    ['POST /api/assets/import', 'assets.update'],
    ['POST /api/assets/remove', 'assets.update'],
    ['POST /api/assets/use', 'assets.update'],
    ['GET /api/invoices/held', 'invoices.held.read'],
    ['POST /api/invoices/held/release', 'invoices.held.release'],
    ['POST /api/sales/invoices/:id/left-out/book', 'invoices.held.release'],
    ['POST /api/invoices/held/dismiss', 'invoices.held.dismiss'],
    ['POST /api/invoices/held/leave-out', 'invoices.held.dismiss'],
    ['GET /api/journals', 'journals.read'],
    ['GET /api/journals/choices', 'journals.read'],
    ['GET /api/journals/:id', 'journals.read'],
    ['POST /api/journals', 'journals.book'],
    ['POST /api/journals/:id/undo', 'journals.undo'],
    ['GET /api/sales/invoices', 'sales.read'],
    ['GET /api/sales/invoices/:id', 'sales.read'],
    ['POST /api/sales/invoices/:id/credits', 'sales.credits.write'],
    ['POST /api/sales/invoices/:id/bad-debts', 'sales.credits.write'],
    ['POST /api/sales/invoices/:id/bad-debts/plan', 'sales.credits.write'],
    ['POST /api/purchases/bills/:id/credits', 'purchases.credits.write'],
    ['POST /api/purchases/bills/:id/credits/plan', 'purchases.credits.write'],
    ['POST /api/sales/invoices/:id/credits/:credit/undo', 'sales.credits.write'],
    ['POST /api/purchases/bills/:id/credits/:credit/undo', 'purchases.credits.write'],
    ['POST /api/purchases/bills/:id/write-off', 'bills.tax.write_off'],
    ['POST /api/purchases/bills/:id/write-off/:writeOff/undo', 'bills.tax.write_off'],
    ['POST /api/sales/invoices/:id/credits/plan', 'sales.credits.write'],
    ['POST /api/sales/invoices/:id/held-uses', 'sales.credits.write'],
    ['POST /api/sales/invoices/:id/refunds', 'sales.credits.write'],
    ['POST /api/sales/invoices/:id/refunds/:payment/undo', 'bank.coding.undo'],
    ['POST /api/purchases/bills/:id/paid-other', 'purchases.bills.pay'],
    ['POST /api/purchases/bills/:id/set-offs', 'purchases.bills.pay'],
    ['POST /api/purchases/bills/:id/paid-other/:payment/undo', 'bank.coding.undo'],
    ['GET /api/purchases/bills', 'purchases.read'],
    ['GET /api/purchases/bills/:id', 'purchases.read'],
    ['POST /api/sales/invoices/:id/void', 'sales.invoices.void'],
    ['POST /api/purchases/bills/:id/void', 'purchases.bills.void'],
    ['POST /api/purchases/bills/:id/number', 'purchases.drafts.approve'],
    ['GET /api/purchases/drafts', 'purchases.read'],
    ['GET /api/purchases/drafts/:id', 'purchases.read'],
    ['POST /api/purchases/drafts', 'purchases.drafts.write'],
    ['POST /api/purchases/drafts/:id', 'purchases.drafts.write'],
    ['POST /api/purchases/drafts/:id/approve/plan', 'purchases.drafts.approve'],
    ['POST /api/purchases/drafts/:id/approve', 'purchases.drafts.approve'],
    ['POST /api/purchases/drafts/:id/discard', 'purchases.drafts.write'],
    ['GET /api/sales/drafts', 'sales.read'],
    ['GET /api/sales/drafts/:id', 'sales.read'],
    ['POST /api/sales/drafts', 'sales.drafts.write'],
    ['POST /api/sales/drafts/:id', 'sales.drafts.write'],
    ['POST /api/sales/drafts/:id/approve/plan', 'sales.drafts.approve'],
    ['POST /api/sales/drafts/:id/approve', 'sales.drafts.approve'],
    ['GET /api/sales/invoice-settings', 'sales.invoices.settings.read'],
    ['POST /api/sales/invoice-settings', 'sales.invoices.settings.update'],
    ['POST /api/sales/drafts/:id/discard', 'sales.drafts.write'],
    ['GET /api/purchases/repeats', 'purchases.read'],
    ['POST /api/purchases/repeats', 'purchases.drafts.write'],
    ['POST /api/purchases/repeats/:id', 'purchases.drafts.write'],
    ['POST /api/purchases/repeats/:id/stop', 'purchases.drafts.write'],
    ['GET /api/contacts', 'contacts.read'],
    ['GET /api/contacts/:id', 'contacts.read'],
    ['POST /api/contacts', 'contacts.write'],
    ['POST /api/contacts/:id', 'contacts.write'],
    ['GET /api/purchases/receipts', 'files.read'],
    ['POST /api/bank/lines/:line/receipts', 'bank.lines.files.add'],
    ['GET /api/bank/lines/:line/files', 'files.read'],
    ['POST /api/bank/lines/:line/files', 'bank.lines.files.add'],
    ['POST /api/bank/lines/:line/files/:file/remove', 'bank.lines.files.remove'],
    ['POST /api/bank/lines/:line/files/:file/keep', 'bank.lines.files.remove'],
    ['GET /api/purchases/drafts/:id/files', 'files.read'],
    ['POST /api/purchases/drafts/:id/files', 'purchases.drafts.write'],
    ['POST /api/purchases/drafts/:id/files/:file/remove', 'purchases.drafts.write'],
    ['GET /api/sales/invoices/:id/files', 'files.read'],
    ['POST /api/sales/invoices/:id/files', 'documents.files.add'],
    ['POST /api/sales/invoices/:id/files/:file/remove', 'documents.files.remove'],
    ['GET /api/purchases/bills/:id/files', 'files.read'],
    ['POST /api/purchases/bills/:id/files', 'documents.files.add'],
    ['POST /api/purchases/bills/:id/files/:file/remove', 'documents.files.remove'],
    ['GET /api/files/:id', 'files.read'],
    ['GET /api/rates', 'rates.read'],
    ['POST /api/rates/import', 'rates.import'],
    ['GET /api/gateways', 'gateways.read'],
    ['POST /api/gateways', 'gateways.update'],
    ['GET /api/reports/trial-balance', 'reports.trial_balance.read'],
    ['GET /api/reports/trial-balance/export', 'reports.trial_balance.export'],
    ['GET /api/tax/account', 'tax.returns.read'],
    ['GET /api/reports/account-lines', 'reports.account_lines.read'],
    ['GET /api/reports/account-lines/export', 'reports.account_lines.export'],
    ['GET /api/reports/general-ledger/export', 'reports.general_ledger.export'],
    ['GET /api/reports/lines', 'reports.lines.read'],
    ['POST /api/reports/lines', 'reports.lines.update'],
    ['POST /api/reports/year-end/lines', 'reports.year_end.update'],
    ['POST /api/reports/year-end/lines/remove', 'reports.year_end.update'],
    ['POST /api/reports/year-end/versions', 'reports.year_end.finalise'],
    ['POST /api/reports/year-end/versions/take-back', 'reports.year_end.finalise'],
    ['POST /api/reports/bank-reconciliation/reconciled', 'reports.bank_reconciliation.record'],
    ['POST /api/reports/bank-reconciliation/reconciled/take-back', 'reports.bank_reconciliation.record'],
    ['GET /api/reports/profit-and-loss', 'reports.profit_and_loss.read'],
    ['GET /api/reports/profit-and-loss/export', 'reports.profit_and_loss.export'],
    ['GET /api/reports/balance-sheet', 'reports.balance_sheet.read'],
    ['GET /api/reports/balance-sheet/export', 'reports.balance_sheet.export'],
    ['GET /api/reports/final-years', 'reports.year_end.read'],
    ['GET /api/reports/year-end', 'reports.year_end.read'],
    ['GET /api/reports/year-end/export', 'reports.year_end.export'],
    ['GET /api/fx/position', 'reports.fx_position.read'],
    ['GET /api/fx/position/export', 'reports.fx_position.export'],
    ['GET /api/reports/bank-reconciliation', 'reports.bank_reconciliation.read'],
    ['GET /api/reports/bank-reconciliation/export', 'reports.bank_reconciliation.export'],
    ['GET /api/reports/party-totals', 'reports.party_totals.read'],
    ['GET /api/reports/party-totals/export', 'reports.party_totals.export'],
    ['GET /api/reports/cash-months', 'reports.cash_months.read'],
    ['GET /api/reports/cash-months/export', 'reports.cash_months.export'],
    ['GET /api/reports/owed', 'reports.owed.read'],
    ['GET /api/reports/owed/summary', 'reports.owed.summary.read'],
    ['GET /api/reports/owed/export', 'reports.owed.export'],
    ['GET /api/tax/registration', 'tax.registration.read'],
    ['POST /api/tax/registration', 'tax.registration.record'],
    ['POST /api/tax/not-registered', 'tax.registration.decline'],
    ['POST /api/tax/registration/take-back', 'tax.registration.record'],
    ['GET /api/tax/filing-period', 'tax.registration.read'],
    ['POST /api/tax/filing-period', 'tax.registration.record'],
    ['POST /api/tax/filing-period/next', 'tax.registration.record'],
    ['POST /api/tax/filing-period/take-back', 'tax.registration.record'],
    ['GET /api/tax/returns', 'tax.returns.read'],
    ['GET /api/tax/returns/:id', 'tax.returns.read'],
    ['GET /api/tax/returns/:id/export', 'tax.returns.export'],
    ['GET /api/tax/filed-elsewhere', 'tax.returns.read'],
    ['POST /api/tax/filed-elsewhere', 'tax.returns.file'],
    ['POST /api/tax/filed-elsewhere/take-back', 'tax.returns.file'],
    ['POST /api/tax/returns', 'tax.returns.file'],
    ['GET /api/tax/returns/:id/untaken', 'tax.returns.read'],
    ['POST /api/tax/returns/:id/amendments', 'tax.returns.file'],
    ['POST /api/tax/returns/:id/outcome', 'tax.returns.file'],
    ['POST /api/tax/returns/:id/withdraw', 'tax.returns.file'],
    ['GET /api/tax/returns/:id/outcome/plan', 'tax.returns.file'],
    ['POST /api/bills/:id/supply-info', 'bills.supply_info.record'],
    ['POST /api/bills/:id/supply-info/withdraw', 'bills.supply_info.record'],
    ['POST /api/bank/lines/:line/coding/supply-info', 'bills.supply_info.record'],
    ['POST /api/bank/lines/:line/coding/supply-info/withdraw', 'bills.supply_info.record'],
    ['POST /api/tax/returns/preview', 'tax.returns.read'],
    ['GET /api/payroll/accounts', 'payroll.accounts.read'],
    ['GET /api/payroll/runs/unbooked', 'payroll.runs.read'],
    ['GET /api/payroll/runs', 'payroll.runs.read'],
    ['GET /api/payroll/runs/:id', 'payroll.runs.read'],
    ['POST /api/payroll/accounts', 'payroll.accounts.update'],
    ['GET /api/menu/figures', 'menu.read'],
    ['GET /api/postings/refused', 'postings.read'],
    ['GET /api/postings/refused/brief', 'postings.read'],
    ['POST /api/postings/refused/:posting/journal', 'journals.book'],
    ['POST /api/postings/refused/:posting/invoice', 'sales.drafts.approve'],
    ['POST /api/postings/refused/:posting/invoice-credit', 'sales.credits.write'],
    ['POST /api/postings/refused/:posting/bill-credit', 'purchases.credits.write'],
    ['POST /api/postings/refused/:posting/payment', 'invoices.held.release'],
    ['POST /api/postings/refused/:posting/bill', 'purchases.drafts.approve'],
    ['POST /api/postings/refused/:posting/rounding', 'tax.returns.file'],
    ['POST /api/postings/refused/:posting/pay-run', 'payroll.runs.book'],
    ['POST /api/postings/refused/:posting/dealt', 'postings.refused.dealt'],
    ['GET /api/summary/layout', 'summary.layout.read'],
    ['POST /api/summary/layout', 'summary.layout.write'],
  ]);
});

test('adding and changing an account take texts only', async () => {
  const bodies = [['add', '{"code":1,"name":"Fees","type":"expense"}'], ['add', '{"code":"1","name":"Fees","type":"expense","reportLine":2}'], ['change', '{"code":"1","name":"Fees"}'], ['offer', '{}']];
  for (const [asked, [route, body]] of bodies.entries()) {
    const own = { ...json, cookie: `__Host-session=${`account${asked}`.padEnd(43, '_')}` };
    assert.deepEqual(codeOf(await send('POST', `/api/accounts/${route}`, own, body)), [400, 'bad_request'], body);
  }
});

test('the mark of an account that can owe money is a yes or no', async () => {
  const bodies = [['', '{"code":"100","label":"Card","canOwe":"yes"}'], ['/one/owing', '{"canOwe":"true"}'], ['/one/owing', '{}']];
  for (const [asked, [route, body]] of bodies.entries()) {
    const own = { ...json, cookie: `__Host-session=${`owing${asked}`.padEnd(43, '_')}` };
    assert.deepEqual(codeOf(await send('POST', `/api/bank/accounts${route}`, own, body)), [400, 'bad_request'], body);
  }
});

test('the name of the session’s business is changed by its user, and a blank one is refused', async () => {
  const own = { ...json, cookie: `__Host-session=${'n'.repeat(43)}` };
  const answer = await send('POST', '/api/business-name', own, '{"name":" Kowhai "}');
  assert.deepEqual([answer.status, JSON.parse(answer.body)], [200, { name: 'Kowhai' }]);
  assert.ok(recorded.at(-1)!.includes(user) && recorded.at(-1)!.includes('books_named'));
  assert.deepEqual(codeOf(await send('POST', '/api/business-name', own, '{"name":"  "}')), [400, 'refused']);
  const again = { ...json, cookie: `__Host-session=${'o'.repeat(43)}` };
  assert.deepEqual(codeOf(await send('POST', '/api/business-name', again, '{}')), [400, 'bad_request']);
});

test('a balance date takes a month as a number, a day for the year end and a yes or no for approval', async () => {
  const { askedBalanceDate } = await built('web/books.controller.js');
  for (const body of [{}, { month: '6' }, { month: 6, approved: 'true' }, { month: 6, lastEnd: '' }, { month: 6, lastEnd: '2026-02-30' }, { month: 6, gst: { filingMonths: '2' } }, { month: 6, gst: { filingMonths: 2, confirmed: 'true' } }]) {
    assert.throws(() => askedBalanceDate(body), { code: 'bad_request' }, JSON.stringify(body));
  }
  assert.deepEqual(askedBalanceDate({ month: 6 }), { month: 6, lastEnd: undefined, approved: false });
  const gst = { filingMonths: 2, confirmed: true };
  assert.deepEqual(askedBalanceDate({ month: 6, gst }), { month: 6, lastEnd: undefined, approved: false, gst });
});

test('refused codes are dismissed up to a time, written as the server writes times', async () => {
  for (const [name, body] of ['{}', '{"through":"yesterday"}', '{"through":"2026-01-01"}'].entries()) {
    const own = { ...json, cookie: `__Host-session=${String(name + 3).repeat(43)}` };
    assert.deepEqual(codeOf(await send('POST', '/api/session/authenticator/seen', own, body)), [400, 'bad_request']);
  }
  const own = { ...json, cookie: `__Host-session=${'x'.repeat(43)}` };
  const answer = await send('POST', '/api/session/authenticator/seen', own, '{"through":"2026-01-01T00:00:00Z"}');
  assert.equal(answer.status, 204);
  const state = await send('GET', '/api/session/authenticator', { cookie: `__Host-session=${'y'.repeat(43)}` });
  assert.deepEqual(JSON.parse(state.body).refusedCodes, { count: 2, last: '1970-01-01T00:00:00.000Z' });
});

test('a route that books or undoes a journal by hand is refused while locked', async () => {
  const own = { ...json, cookie: `__Host-session=${'u'.repeat(43)}` };
  for (const path of ['/api/journals', `/api/journals/${randomUUID()}/undo`]) {
    assert.deepEqual(codeOf(await send('POST', path, own, '{}')), [403, 'locked'], path);
  }
  unlocked = new Date(Date.now() + 60_000);
  try {
    const again = { ...json, cookie: `__Host-session=${'v'.repeat(43)}` };
    assert.deepEqual(codeOf(await send('POST', '/api/journals/no-id/undo', again, '{}')), [404, 'not_found']);
    assert.deepEqual(codeOf(await send('POST', '/api/journals?dryRun=yes', again, '{}')), [400, 'bad_request']);
  } finally {
    unlocked = null;
  }
});

test('a bad date for the choices and a bad id of a journal are refused without an unlock', async () => {
  const own = { cookie: `__Host-session=${'_'.repeat(43)}` };
  for (const query of ['date=2024-02-30', 'date=2024-05-01&date=2024-05-02']) {
    assert.deepEqual(codeOf(await send('GET', `/api/journals/choices?${query}`, own)), [400, 'bad_request'], query);
  }
  const other = { cookie: `__Host-session=${'-'.repeat(43)}` };
  assert.deepEqual(codeOf(await send('GET', '/api/journals/no-id', other)), [404, 'not_found']);
});

test('an authenticator code is not asked for on a server without a key file', async () => {
  const own = { ...json, cookie: `__Host-session=${'w'.repeat(43)}` };
  const answer = await send('POST', '/api/session/unlock', own, '{"code":"123456"}');
  assert.deepEqual(codeOf(answer), [400, 'refused']);
  assert.deepEqual(JSON.parse(answer.body).error.details, [{ code: 'authenticator_not_set_up' }]);
});

test('the opening balances are corrected only with a reason, what was shown and a code that is checked', async () => {
  const booking = { date: '2026-03-31', csv: 'code,debit,credit\n', replaces: 'shown', reason: 'late bills', code: '123456' };
  let asked = 0;
  const post = async (body: object) => {
    const own = { ...json, cookie: `__Host-session=${`correct${asked++}`.padEnd(43, '_')}` };
    const answer = await send('POST', '/api/opening/correction', own, JSON.stringify({ ...booking, ...body }));
    return [...codeOf(answer), JSON.parse(answer.body).error.details?.[0].code];
  };
  assert.deepEqual(await post({ reason: undefined }), [400, 'refused', 'bad_reason']);
  assert.deepEqual(await post({ replaces: undefined }), [400, 'bad_request', undefined]);
  assert.deepEqual(await post({ code: undefined }), [400, 'bad_request', undefined]);
  assert.deepEqual(await post({}), [400, 'refused', 'authenticator_not_set_up']);
  const headers = { ...json, cookie: `__Host-session=${'dry'.padEnd(43, '_')}` };
  const dry = await send('POST', '/api/opening/correction?dryRun=true', headers, JSON.stringify({ date: booking.date, csv: 'code\n' }));
  assert.deepEqual([...codeOf(dry), JSON.parse(dry.body).error.details[0].code], [400, 'refused', 'bad_header']);
  const before = web;
  web = await start(database, undefined, undefined, { authenticatorKeys: [{ id: 'one', key: Buffer.alloc(32, 7) }] });
  try {
    assert.deepEqual(await post({}), [400, 'refused', 'not_enrolled']);
  } finally {
    await web.close();
    web = before;
  }
});

test('a return is withdrawn only with one of two reasons it was wrong and a code that is checked', async () => {
  const withdrawal = { was: 'never_sent', reason: 'wrong day', code: '123456' };
  let asked = 0;
  const post = async (body: object) => {
    const own = { ...json, cookie: `__Host-session=${`withdraw${asked++}`.padEnd(43, '_')}` };
    const answer = await send('POST', `/api/tax/returns/${randomUUID()}/withdraw`, own, JSON.stringify({ ...withdrawal, ...body }));
    return [...codeOf(answer), JSON.parse(answer.body).error.details?.[0].code];
  };
  assert.deepEqual(await post({ was: 'wrong' }), [400, 'bad_request', undefined]);
  assert.deepEqual(await post({ reason: 'x'.repeat(201) }), [413, 'too_large', undefined]);
  assert.deepEqual(await post({ code: undefined }), [400, 'bad_request', undefined]);
  assert.deepEqual(await post({}), [400, 'refused', 'authenticator_not_set_up']);
  const before = web;
  web = await start(database, undefined, undefined, { authenticatorKeys: [{ id: 'one', key: Buffer.alloc(32, 7) }] });
  try {
    assert.deepEqual(await post({}), [400, 'refused', 'not_enrolled']);
  } finally {
    await web.close();
    web = before;
  }
});

test('the books are neither closed nor reopened without a code that is checked', async () => {
  const authenticatorKeys = [{ id: 'one', key: Buffer.alloc(32, 7) }];
  const other = await start(database, undefined, undefined, { authenticatorKeys });
  const before = web;
  web = other;
  const written = writes.length;
  try {
    let asked = 0;
    const post = async (path: string, body: object) => {
      const own = { ...json, cookie: `__Host-session=${`close${asked++}`.padEnd(43, '_')}` };
      const answer = await send('POST', path, own, JSON.stringify(body));
      return [...codeOf(answer), JSON.parse(answer.body).error.details?.[0].code];
    };
    for (const [path, through] of [
      ['/api/books/closes', '2026-01-31'],
      ['/api/books/closes/reopen', '2026-01-31'],
      ['/api/books/closes/reopen', null],
    ]) {
      assert.deepEqual(await post(path!, { through }), [400, 'bad_request', undefined]);
      assert.deepEqual(await post(path!, { through, code: '123456' }), [400, 'refused', 'not_enrolled']);
    }
    assert.deepEqual(await post('/api/books/closes/reopen', { code: '123456' }), [400, 'bad_request', undefined]);
    assert.deepEqual(await post('/api/books/closes', { through: null, code: '123456' }), [400, 'bad_request', undefined]);
    assert.ok(!writes.slice(written).includes('INSERT INTO book_closes'));
  } finally {
    web = before;
    await other.close();
  }
});

test('a code that is right reaches the books, and a wrong one does not', async () => {
  const authenticatorKeys = readKeys(`one ${Buffer.alloc(32, 7).toString('base64')}`);
  const secret = Buffer.alloc(20, 1);
  const asks = counted.length;
  const { keyId, sealed } = seal(authenticatorKeys, { tenant, user }, secret);
  authenticator = { sealed, key_id: keyId, last_step: null, wrong: 0, wait_until: null };
  const other = await start(database, undefined, undefined, { authenticatorKeys });
  const before = web;
  web = other;
  try {
    let asked = 0;
    const post = async (path: string, through: string | null, code: string, body: object = { through }) => {
      const own = { ...json, cookie: `__Host-session=${`proven${asked++}`.padEnd(43, '_')}` };
      const answer = await send('POST', path, own, JSON.stringify({ ...body, code }));
      const { error, ...rest } = JSON.parse(answer.body);
      return [answer.status, error ? (answer.status === 404 ? error.code : error.details[0].code) : rest];
    };
    const right = () => totpCode(secret, stepAt(new Date()));
    const wrong = () => totpCode(secret, stepAt(new Date()) + 100);
    assert.deepEqual(await post('/api/books/closes', '2026-01-31', wrong()), [400, 'code_wrong']);
    assert.deepEqual(await post('/api/books/closes', '2026-01-31', right()), [400, 'close_pending']);
    assert.deepEqual(await post('/api/books/closes/reopen', null, right()), [200, { closedThrough: null }]);
    const withdraw = (code: string) =>
      post(`/api/tax/returns/${randomUUID()}/withdraw`, null, code, { was: 'never_sent', reason: 'wrong day' });
    assert.deepEqual(await withdraw(wrong()), [400, 'code_wrong']);
    assert.deepEqual(await withdraw(right()), [404, 'not_found']);
  } finally {
    authenticator = undefined;
    counted.length = asks;
    web = before;
    await other.close();
  }
});

test('enrolling answers the secret and the address of it', async () => {
  const authenticatorKeys = [{ id: 'one', key: Buffer.alloc(32, 7) }];
  const other = await start(database, undefined, undefined, { authenticatorKeys });
  const before = web;
  web = other;
  try {
    const answer = await send('POST', '/api/session/authenticator/enrol', { ...json, ...signedIn }, '{}');
    assert.equal(answer.status, 200);
    const { secret, uri } = JSON.parse(answer.body);
    assert.match(secret, /^[A-Z2-7]{32}$/);
    assert.ok(uri.startsWith(`otpauth://totp/Magntre%20Accounting:Sam?secret=${secret}&`));
    for (const [name, body] of ['{"code":123456}', '{"code":""}', `{"code":"${'1'.repeat(65)}"}`].entries()) {
      const own = { ...json, cookie: `__Host-session=${String(name).repeat(43)}` };
      assert.deepEqual(codeOf(await send('POST', '/api/session/unlock', own, body)), [400, 'bad_request']);
    }
  } finally {
    web = before;
    await other.close();
  }
});

test('a return preview is refused for a tenant that is not registered', async () => {
  const session = { ...json, cookie: `__Host-session=${'q'.repeat(43)}` };
  assert.deepEqual(codeOf(await send('POST', '/api/tax/returns/preview', session, '{}')), [400, 'refused']);
});

test('a journal and its undo are judged by the ledger’s lock and the day named', async () => {
  let reachable = true;
  const saved: unknown[][] = [];
  const written = { id: randomUUID(), date: '2026-03-28', reason: 'found later', state: 'booked', undo: null, writtenAt: new Date(0), lines: [] };
  const original = { id: randomUUID(), key: 'journal/x', kind: 'journal', date: '2026-03-28', state: 'booked', lines: 2, result: false, undone: false };
  const line = { account: '600', amount: '100', taxCode: null, tax: null, description: null };
  const draft = { id: randomUUID(), revision: 1, supplier: 'Sample Supplies', number: '7', date: '2026-03-28', dueDate: null, currency: 'NZD', reference: null, note: null, lines: [line], approved: false, contactId: null };
  const amendment = { registrationId: 'r1', start: '2025-10-01', end: '2026-03-31', version: 2, state: 'requested', requestedOn: '2026-04-02', outcome: null as string | null };
  const registered = { id: 'r1', startsOn: '2024-04-01', registered: true, basis: 'payments', filingMonths: 6, cycleEndMonth: 3, rounding: 'per_line' };
  const sale = { id: 'd1', date: '2026-03-01', documentDate: null, code: 'standard_sale', net: '3', tax: '1', gross: '4', total: '4', currency: 'NZD' };
  const amending = (text: string): unknown[] | undefined => {
    if (text.startsWith('SELECT r.registration_id AS "registrationId"')) return [amendment];
    if (text.startsWith('SELECT country FROM books')) return [{ country: 'NZ' }];
    if (text.startsWith('SELECT starts_on::text')) return [{ startsOn: '1900-01-01', balanceMonth: 3 }];
    if (text.startsWith('SELECT r.id, s.starts_on')) return [registered];
    if (text.includes('AND i.return_id = $2') || text.includes('BETWEEN $2 AND $3')) return [sale, sale, sale];
    if (text.startsWith('SELECT "end", boxes')) return [];
    if (text.includes('p.reverses_posting_id IS NULL')) return [];
    if (text.startsWith('SELECT count(*)::int AS count FROM bank_lines')) return [{ count: 0 }];
    if (text.startsWith('SELECT id FROM return_previews')) return [{ id: 'p1' }];
    if (text.startsWith('SELECT ledger_id AS "ledgerId"')) return [{ ledgerId: 'ledger', currency: 'NZD' }];
    if (text.startsWith('SELECT time_zone AS zone')) return [{ zone: 'UTC' }];
    if (text.startsWith('SELECT id, role FROM accounts')) return [{ id: 'a4', role: 'tax' }, { id: 'a5', role: 'tax_rounding' }];
  };
  let taxing = false;
  const booking = {
    ...database,
    withTenant: async (_tenant: string, work: (client: object) => unknown) =>
      work({
        query: async (text: string, values?: unknown[]) => {
          if (text.startsWith('SELECT b.ledger_id')) return { rows: [{ ledger: 'ledger', account: 'ledger-100', timeZone: 'UTC' }] };
          if (text.startsWith('SELECT home_currency')) return { rows: [{ currency: 'NZD', timeZone: 'UTC' }] };
          if (/^SELECT a\.id, a\.code, (a\.name, )?a\.type/.test(text)) {
            const control = ['payable', 'tax_pending'].map((role) => ({ id: role, code: role, name: role, type: 'liability', role }));
            return { rows: [accounts[0], { id: 'a3', code: '600', name: 'Supplies', type: 'expense', role: null }, ...control] };
          }
          if (text.startsWith('SELECT id, revision')) return { rows: [draft] };
          const tax = taxing ? amending(text) : undefined;
          if (tax) return { rows: tax };
          if (text.startsWith('SELECT FROM documents WHERE tenant_id = $1 AND (id = $2')) return { rows: [], rowCount: 0 };
          if (text.startsWith('SELECT split_part')) return { rows: [written] };
          if (text.startsWith('SELECT p.id, p.external_id')) return { rows: [original] };
          if (text.startsWith('SELECT d.removed_at IS NOT NULL')) return { rows: [{ removed: false, before: false, approved: true, paid: false }] };
          if (text.startsWith('SELECT FROM postings WHERE tenant_id')) return { rows: [], rowCount: 0 };
          if (text.startsWith('SELECT l.bank_account_id')) return { rows: [{}] };
          if (text.startsWith('SELECT FROM bank_matches m') && text.includes('money_held_use')) return { rows: [], rowCount: 0 };
          if (text.startsWith('SELECT p.state, m.released_at')) return { rows: [{ state: 'booked', released: false, undone: false }] };
          if (text.startsWith('SELECT m.released_at IS NULL')) return { rows: [{ same: true, stands: true }] };
          if (text.startsWith('INSERT INTO postings')) saved.push(values!.slice(3));
          if (text.startsWith('INSERT INTO')) return { rows: [], rowCount: 1 };
          return client.query(text);
        },
      }),
  };
  const ledger = asTheLedger({
    getBalance: async () => {
      if (!reachable) throw Object.assign(new Error('no connection'), { code: 14 });
      return { totals: [], final: false, locked_through: '2026-03-31' };
    },
  });
  const journal = JSON.stringify({
    id: randomUUID(),
    date: '2026-03-28',
    reason: 'found later',
    lines: [{ account: '100', side: 'debit', amount: '1.00' }, { account: '600', side: 'credit', amount: '1.00' }],
  });
  const post = (letter: string, path: string) =>
    send('POST', path, { ...json, cookie: `__Host-session=${letter.repeat(43)}` }, journal);
  const details = (answer: Answer) => JSON.parse(answer.body).error.details;
  const planned = { date: '2026-03-28', tax: [] };
  const first = web;
  web = await start(booking, ledger, false, { jsonBytes: 1024 });
  unlocked = new Date(Date.now() + 60_000);
  try {
    const undo = `/api/journals/${written.id}/undo`;
    const moved = { bookedOn: '2026-04-01' };
    assert.deepEqual(details(await post('h', '/api/journals')), [{ code: 'period_locked', value: '2026-04-01' }]);
    assert.deepEqual(JSON.parse((await post('h', '/api/journals?dryRun=true')).body), { ...planned, moved });
    assert.deepEqual(JSON.parse((await post('g', `${undo}?dryRun=true`)).body), { moved });
    assert.deepEqual(JSON.parse((await post('a', '/api/journals?dryRun=true&bookOn=2026-04-01')).body), { ...planned, moved });
    assert.deepEqual(JSON.parse((await post('f', `${undo}?dryRun=true&bookOn=2026-04-01`)).body), { moved });
    const bill = await send('POST', `/api/purchases/drafts/${draft.id}/approve/plan`, { ...json, cookie: `__Host-session=${'p'.repeat(43)}` }, '{"revision":1}');
    assert.deepEqual(JSON.parse(bill.body).moved, moved);
    const paid = { id: randomUUID(), date: '2026-03-28', account: '900', amount: '4600' };
    const payOther = (letter: string, query: string) =>
      send('POST', `/api/purchases/bills/${randomUUID()}/paid-other${query}`, { ...json, cookie: `__Host-session=${letter.repeat(43)}` }, JSON.stringify(paid));
    assert.deepEqual(details(await payOther('Q', '?dryRun=true')), [{ code: 'payment_exists', value: paid.id }]);
    assert.deepEqual(JSON.parse((await payOther('R', '')).body), { id: paid.id });
    const refund = (letter: string, query: string) =>
      send('POST', `/api/sales/invoices/${randomUUID()}/refunds${query}`, { ...json, cookie: `__Host-session=${letter.repeat(43)}` }, JSON.stringify(paid));
    assert.deepEqual(details(await refund('Q', '?dryRun=true')), [{ code: 'payment_exists', value: paid.id }]);
    assert.deepEqual(JSON.parse((await refund('R', '')).body), { id: paid.id });
    original.undone = true;
    assert.deepEqual(JSON.parse((await post('f', `${undo}?dryRun=true&bookOn=2026-04-01`)).body), {});
    original.undone = false;
    original.date = '2026-04-02';
    assert.deepEqual(JSON.parse((await post('i', `${undo}?dryRun=true`)).body), {});
    original.date = '2026-03-28';
    const lineUndo = async (letter: string, query: string) => {
      const session = { ...json, cookie: `__Host-session=${letter.repeat(43)}` };
      return send('POST', `/api/bank/lines/${bankAccount.id}/coding/undo${query}`, session, '{"key":"journal/x"}');
    };
    assert.deepEqual(JSON.parse((await lineUndo('j', '?dryRun=true')).body), { moved });
    assert.deepEqual(codeOf(await lineUndo('j', '?dryRun=yes')), [400, 'bad_request']);
    assert.deepEqual(codeOf(await lineUndo('k', '?bookOn=soon')), [400, 'bad_request']);
    assert.equal(saved.length, 0);
    assert.equal((await post('b', '/api/journals?bookOn=2026-04-01')).status, 200);
    assert.deepEqual(saved, [['2026-04-01', '2026-03-28']]);
    assert.deepEqual(details(await post('b', undo)), [{ code: 'period_locked', value: '2026-04-01' }]);
    assert.equal((await post('c', `${undo}?bookOn=2026-04-01`)).status, 200);
    assert.deepEqual(codeOf(await post('c', '/api/journals?bookOn=soon')), [400, 'bad_request']);
    const voided = (letter: string, bookOn?: string) =>
      send('POST', `/api/purchases/bills/${randomUUID()}/void`, { ...json, cookie: `__Host-session=${letter.repeat(43)}` }, JSON.stringify({ reason: 'twice', bookOn }));
    assert.deepEqual(details(await voided('l')), [{ code: 'period_locked', value: '2026-04-01' }]);
    taxing = true;
    const outcome = `/api/tax/returns/${randomUUID()}/outcome`;
    const owned = { ...json, cookie: `__Host-session=${'r'.repeat(43)}` };
    assert.deepEqual(JSON.parse((await send('GET', `${outcome}/plan`, owned)).body), { moved: { ...moved, years: { counts: '2027-03-31', not: '2026-03-31' } }, rounded: true });
    const accepted = (letter: string, bookOn?: string) =>
      send('POST', outcome, { ...json, cookie: `__Host-session=${letter.repeat(43)}` }, JSON.stringify({ outcome: 'accepted', decidedOn: '2026-04-03', bookOn }));
    assert.deepEqual(details(await accepted('r')), [{ code: 'period_locked', value: '2026-04-01' }]);
    saved.length = 0;
    await accepted('s', '2026-04-01');
    assert.deepEqual(saved, [['2026-04-01', '2026-03-31']]);
    const asked = (letter: string, path: string, body: object) =>
      send('POST', path, { ...json, cookie: `__Host-session=${letter.repeat(43)}` }, JSON.stringify(body));
    const preview = await asked('t', '/api/tax/returns/preview', { periodEnd: '2026-03-31' });
    assert.deepEqual(JSON.parse(preview.body).moved?.bookedOn, '2026-04-01', preview.body);
    assert.deepEqual(codeOf(await asked('x', outcome, { outcome: 'accepted', decidedOn: '2026-04-03', bookOn: 'soon' })), [400, 'bad_request']);
    const filing = { previewId: randomUUID(), filedOn: '2026-04-03', bookOn: '2026-02-30' };
    assert.deepEqual(codeOf(await asked('y', '/api/tax/returns', filing)), [400, 'bad_request']);
    assert.deepEqual(codeOf(await asked('y', '/api/tax/filed-elsewhere', { through: '2026-02-30' })), [400, 'bad_request']);
    assert.deepEqual(codeOf(await asked('q', '/api/tax/filed-elsewhere/take-back', { from: '2026-02-30' })), [400, 'bad_request']);
    const registering = { from: '2026-04-01', filingMonths: 2, cycleEndMonth: '3' };
    assert.deepEqual(codeOf(await asked('v', '/api/tax/registration', registering)), [400, 'bad_request']);
    const noSuchDay = await asked('v', '/api/tax/registration', { ...registering, from: '2026-02-30', filingMonths: '2' });
    assert.deepEqual(details(noSuchDay), [{ code: 'date' }]);
    const chosen = { ...registering, filingMonths: '2' };
    assert.deepEqual(details(await asked('w', '/api/tax/registration', { ...chosen, basis: 'invoice' })), [{ code: 'field' }]);
    assert.deepEqual(details(await asked('u', '/api/tax/registration', { ...chosen, from: '2027-04-01' })), [{ code: 'registered' }]);
    amendment.outcome = 'accepted';
    assert.deepEqual(details(await send('GET', `${outcome}/plan`, { ...json, cookie: `__Host-session=${'z'.repeat(43)}` })), [{ code: 'decided' }]);
    amendment.state = 'filed';
    assert.deepEqual(details(await send('GET', `${outcome}/plan`, { ...json, cookie: `__Host-session=${'t'.repeat(43)}` })), [{ code: 'not_requested' }]);
    taxing = false;
    reachable = false;
    assert.deepEqual(codeOf(await voided('m', '2026-04-01')), [503, 'unavailable']);
    const approved = await send('POST', `/api/purchases/drafts/${randomUUID()}/approve`, { ...json, cookie: `__Host-session=${'o'.repeat(43)}` }, '{"revision":1,"bookOn":"2026-04-01"}');
    assert.deepEqual(codeOf(approved), [503, 'unavailable']);
    assert.equal((await voided('n')).status, 200);
    assert.deepEqual(JSON.parse((await post('d', '/api/journals?dryRun=true')).body), planned);
    for (const [letter, path] of [['d', '/api/journals'], ['e', undo]]) {
      assert.deepEqual(codeOf(await post(letter, `${path}?bookOn=2026-04-01`)), [503, 'unavailable'], path);
    }
    await web.close();
    web = await start(booking, undefined, false, { jsonBytes: 1024 });
    assert.deepEqual(details(await post('a', '/api/journals?dryRun=true&bookOn=2026-04-01')), [{ code: 'book_on' }]);
    assert.deepEqual(JSON.parse((await post('a', '/api/journals?dryRun=true')).body), planned);
  } finally {
    unlocked = null;
    await web.close();
    web = first;
  }
});

test('a session is read and ended, within its limit', { timeout: 5000 }, async () => {
  lines.length = 0;
  assert.deepEqual(codeOf(await send('GET', '/api/session')), [401, 'unauthorized']);
  const read = await send('GET', '/api/session', signedIn);
  assert.deepEqual(JSON.parse(read.body), { user: { name: 'Sam' }, permissions: [...shownPermissions], businessName: 'Example Trading', country: 'NZ', currency: 'NZD', decimals: 2, timeZone: 'UTC', finalThrough: '2025-03-31' });
  const ended = await send('DELETE', '/api/session', { ...json, ...signedIn });
  assert.equal(ended.status, 204);
  assert.match(String(ended.headers['set-cookie']), /^__Host-session=;.*Max-Age=0$/);
  const before = lookups;
  const over = await send('GET', '/api/session', signedIn);
  assert.deepEqual(codeOf(over), [429, 'too_many_requests']);
  assert.equal(over.headers['retry-after'], '60');
  assert.equal(lookups, before, 'a request over its limit does not reach the database');
  const another = { cookie: `__Host-session=${'b'.repeat(43)}` };
  assert.equal((await send('GET', '/api/session', another)).status, 200);
  const line = (await lineWith(204)) as { tenant?: string; user?: string };
  assert.deepEqual([line.tenant, line.user], [tenant, user]);
});

test('the books API takes a CSV file and says why it refuses one', async () => {
  const session = (letter: string) => ({ cookie: `__Host-session=${letter.repeat(43)}` });
  const post = (letter: string, path: string, body: string, type = 'text/csv') =>
    send('POST', path, { ...json, ...session(letter), 'content-type': type }, body);
  const detailed = (answer: Answer) => [...codeOf(answer), JSON.parse(answer.body).error.details];
  assert.deepEqual(codeOf(await send('GET', '/api/opening')), [401, 'unauthorized']);
  assert.deepEqual(JSON.parse((await send('GET', '/api/accounts', session('c'))).body), {
    accounts: [{ code: '100', name: 'Bank', type: 'asset' }, { code: 'OPENING', name: 'Opening', type: 'equity', reserved: true }],
  });
  assert.deepEqual(JSON.parse((await send('GET', '/api/opening', session('c'))).body), { opening: null, sends: true, gst: null, corrected: [] });
  const header = await post('d', '/api/accounts/import', 'code\n');
  assert.deepEqual(detailed(header), [400, 'refused', [{ code: 'bad_header', row: 1 }]]);
  const unset = await post('d', '/api/accounts/import?dryRun=true', 'code,name,type\n');
  assert.deepEqual(detailed(unset), [409, 'conflict', [{ code: 'no_books' }]]);
  assert.deepEqual(codeOf(await post('e', '/api/accounts/import', '{}', 'application/json')), [415, 'unsupported_media_type']);
  assert.deepEqual(codeOf(await post('e', '/api/opening?dryRun=yes', 'code\n')), [400, 'bad_request']);
  assert.deepEqual(codeOf(await post('9', '/api/opening/items?dryRun=yes', 'kind\n')), [400, 'bad_request']);
  assert.deepEqual(codeOf(await post('0', '/api/opening/items', '{}', 'application/json')), [415, 'unsupported_media_type']);
  const balances = 'code,debit,credit\n100,5.00,\n';
  const plan = await post('f', '/api/opening?date=2026-03-31&dryRun=true', balances);
  assert.deepEqual(JSON.parse(plan.body).difference, { amount: '500', currency: 'NZD' });
  const disagreed = await post('f', '/api/opening?date=2026-03-31&difference=5.00', balances);
  assert.deepEqual(detailed(disagreed), [409, 'conflict', [{ code: 'difference' }]]);
});

test('the screen is told whether what a business books is sent', async () => {
  const kept = web;
  try {
    for (const [served, sends] of [[user, false], [tenant, true]] as const) {
      web = await start(database, undefined, undefined, { tenant: served });
      const answer = await send('GET', '/api/opening', { cookie: `__Host-session=${'o'.repeat(43)}` });
      await web.close();
      assert.deepEqual(JSON.parse(answer.body), { opening: null, sends, gst: null, corrected: [] });
    }
  } finally {
    web = kept;
  }
});

test('a dry run of unpaid items answers what saving would store, and writes nothing', async () => {
  const answers: [string, object[]][] = [
    ['SELECT country', [{ country: 'NZ' }]],
    ['tax_registrations', []],
    ['items.carried', [{ currency: 'NZD', carried: '0', held: '0', taxed: false }]],
    ['home_currency', [{ currency: 'NZD' }]],
    ["p.kind = 'opening'", [{ date: '2026-03-31', entry: 'e', account: 'a', role: 'payable', side: 'credit', amount: '11500', currency: 'NZD' }]],
    ['FROM bank_accounts b', [{ id: 'a400', code: '400', role: null, bank: false }]],
    ['FROM documents d', []],
    ['SELECT DISTINCT', [{ count: 1 }]],
  ];
  const written: string[] = [];
  const books = {
    ...client,
    query: async (text: string, values?: unknown[]) => {
      if (/^\s*(INSERT|UPDATE|DELETE)\b/.test(text) && !text.includes('sessions')) written.push(text);
      const found = text.startsWith('SELECT u.id') ? undefined : answers.find(([part]) => text.includes(part));
      return found ? { rows: found[1] } : client.query(text, values);
    },
  };
  const first = web;
  web = await start({ ...database, withTenant: async (_tenant: string, work: (given: typeof client) => unknown) => work(books) });
  try {
    const headers = { ...json, cookie: `__Host-session=${'7'.repeat(43)}`, 'content-type': 'text/csv' };
    const file = 'kind,number,party,date,account,code,gross,tax,supply_info\nbill,1,Someone,2026-03-01,400,,115.00,,\n';
    const answer = await send('POST', '/api/opening/items?dryRun=true', headers, file);
    const nzd = (amount: string) => ({ amount, currency: 'NZD' });
    const side = (amount: string) => ({ file: nzd(amount), opening: nzd(amount), difference: nzd('0') });
    assert.equal(answer.status, 200, answer.body);
    assert.deepEqual(JSON.parse(answer.body), {
      added: 1,
      known: 0,
      contacts: 1,
      sides: [{ side: 'receivable', ...side('0') }, { side: 'payable', ...side('11500') }],
      gstDiffers: false,
      gstToMove: false,
    });
    const cookie = { cookie: `__Host-session=${'7'.repeat(42)}2` };
    const listed = await send('GET', '/api/opening/items', cookie);
    assert.equal(listed.status, 200, listed.body);
    assert.deepEqual(JSON.parse(listed.body).items, []);
    const unknown = await send('DELETE', '/api/opening/items/nothing', { ...json, ...cookie });
    assert.deepEqual([unknown.status, JSON.parse(unknown.body).error.details[0].code], [400, 'no_item']);
    assert.deepEqual(written, []);
    const row = { kind: 'bill', number: '1', party: 'Someone', date: '2026-03-01', dueDate: null, currency: 'NZD', home: 'NZD' };
    answers.unshift(['JOIN document_lines l ON', [{ ...row, account: '400', code: null, gross: '11500', tax: '0', supplyInfo: null, worth: '11500' }]]);
    const gone = await send('DELETE', '/api/opening/items/019de000-0000-7000-8000-000000000001', { ...json, cookie: `__Host-session=${'7'.repeat(42)}3` });
    assert.equal(gone.status, 200, gone.body);
    assert.deepEqual(JSON.parse(gone.body), {
      ...{ kind: 'bill', number: '1', party: 'Someone', date: '2026-03-01', dueDate: null },
      lines: [{ account: '400', code: null, supplyInfo: null, gross: nzd('11500'), tax: nzd('0'), worth: null }],
    });
  } finally {
    await web.close();
    web = first;
  }
});

test('a signed-in person whose role does not hold a route’s permission is forbidden it', async () => {
  const demoted = {
    ...client,
    query: async (text: string, values?: unknown[]) =>
      text.startsWith('SELECT u.id') ? { rows: [{ user, name: 'Sam', role: 'visitor', live: true }] } : client.query(text, values),
  };
  const first = web;
  web = await start({ ...database, withTenant: async (_tenant: string, work: (given: typeof client) => unknown) => work(demoted) });
  try {
    const cookie = { cookie: `__Host-session=${'n'.repeat(43)}` };
    const answer = await send('GET', '/api/opening', cookie);
    assert.deepEqual(codeOf(answer), [403, 'forbidden']);
    const items = await send('POST', '/api/opening/items', { ...json, ...cookie, 'content-type': 'text/csv' }, 'kind\n');
    assert.deepEqual(codeOf(items), [403, 'forbidden']);
    const another = { cookie: `__Host-session=${'n'.repeat(42)}2` };
    assert.deepEqual(codeOf(await send('GET', '/api/opening/items', another)), [403, 'forbidden']);
    assert.deepEqual(codeOf(await send('DELETE', '/api/opening/items/nothing', { ...json, ...another })), [403, 'forbidden']);
  } finally {
    await web.close();
    web = first;
  }
});

test('keeping a removed file answers not found for another file and conflict when something else holds it', async () => {
  const held = {
    ...client,
    query: async (text: string, values?: unknown[]) => {
      if (text.startsWith('SELECT u.id')) return client.query(text, values);
      const rows = (text.includes('HAVING') || text.includes('AS kind') ? [{}] : []) as never[];
      return { rows, rowCount: rows.length };
    },
  };
  const first = web;
  web = await start({ ...database, withTenant: async (_tenant: string, work: (given: typeof client) => unknown) => work(held) });
  try {
    const headers = { ...json, cookie: `__Host-session=${'n'.repeat(43)}` };
    const keep = async (line: string) => codeOf(await send('POST', `/api/bank/lines/${line}/files/${user}/keep`, headers, '{}'));
    assert.deepEqual(await keep('none'), [404, 'not_found']);
    assert.deepEqual(await keep(tenant), [409, 'conflict']);
  } finally {
    await web.close();
    web = first;
  }
});

test('the postings waiting too long for the ledger are counted for the session’s tenant', async () => {
  assert.deepEqual(codeOf(await send('GET', '/api/postings/waiting')), [401, 'unauthorized']);
  const read = await send('GET', `/api/postings/waiting?tenant=${user}`, { cookie: `__Host-session=${'w'.repeat(43)}` });
  assert.deepEqual(JSON.parse(read.body), { count: 3, minutes: 10 });
  assert.deepEqual(counted, [[tenant, 10]]);
});

test('the pay runs that are not booked are those of the session’s tenant', async () => {
  counted.length = 0;
  const read = await send('GET', `/api/payroll/runs/unbooked?tenant=${user}`, { cookie: `__Host-session=${'W'.repeat(43)}` });
  assert.deepEqual(JSON.parse(read.body), { runs: [{ id: 'week-27', payDate: '2026-07-08', state: 'SAVED', reason: null }], waiting: 1 });
  assert.deepEqual(counted, [tenant]);
});

test('bank accounts and their lines are read, and an unknown account is not found', async () => {
  const get = (letter: string, path: string) => send('GET', path, { cookie: `__Host-session=${letter.repeat(43)}` });
  assert.deepEqual(codeOf(await send('GET', '/api/bank/accounts')), [401, 'unauthorized']);
  assert.deepEqual(JSON.parse((await get('g', '/api/bank/accounts')).body), { accounts: [{ ...bankAccount, decimals: 2 }] });
  const lines = `/api/bank/accounts/${bankAccount.id}/lines`;
  const { amount, currency, coding, ...line } = bankLine;
  const listed = { lines: [{ ...line, amount: { amount, currency }, coding: { state: coding } }], next: null, newer: false };
  assert.deepEqual(JSON.parse((await get('g', lines)).body), { ...listed, open: null, held: null });
  late = [{ id: bankLine.id }];
  assert.deepEqual(JSON.parse((await get('U', lines)).body).lines[0].coding, { state: coding, late: true });
  late = [];
  assert.deepEqual(JSON.parse((await get('T', `${lines}?open=true`)).body), { ...listed, open: 4, held: 1 });
  assert.deepEqual(codeOf(await get('h', `${lines}?before=x`)), [400, 'bad_request']);
  assert.deepEqual(codeOf(await get('y', `${lines}?line=x`)), [404, 'not_found']);
  assert.deepEqual(codeOf(await get('z', `${lines}?line=${tenant}&before=${Buffer.from(`2026-04-02 ${tenant}`).toString('base64url')}`)), [400, 'bad_request']);
  assert.deepEqual(codeOf(await get('h', `/api/bank/accounts/${tenant}/lines`)), [404, 'not_found']);
  assert.deepEqual(codeOf(await get('U', `${lines}?open=yes`)), [400, 'bad_request']);
});

test('a held line needs its decision, and a bank file is CSV, tried dry and then saved', async () => {
  const post = (letter: string, path: string, body: string, type = 'application/json') =>
    send('POST', path, { ...json, cookie: `__Host-session=${letter.repeat(43)}`, 'content-type': type }, body);
  const held = `/api/bank/lines/${bankAccount.id}/held`;
  const uploads = `/api/bank/accounts/${bankAccount.id}/uploads`;
  assert.deepEqual(codeOf(await post('P', held, '{}')), [400, 'bad_request']);
  assert.deepEqual(codeOf(await post('P', `${uploads}?dryRun=true&add=x`, 'a', 'text/csv')), [400, 'bad_request']);
  assert.deepEqual(codeOf(await post('R', uploads, '{}')), [415, 'unsupported_media_type']);
  const csv = 'Date,Amount,Payee\n02/04/2026,-5.00,Shop\n02/04/2026,0,Nil';
  const send_ = async (letter: string, query: string) => JSON.parse((await post(letter, `${uploads}${query}`, csv, 'text/csv')).body);
  writes.length = 0;
  const row = { row: 2, date: '2026-04-02', amount: { amount: '-500', currency: 'NZD' }, description: 'Shop', verdict: 'new', chosen: true };
  assert.deepEqual(await send_('R', '?dryRun=true'), { lines: [row], zero: 1, early: 0, upload: null });
  assert.equal(writes.some((write) => write.startsWith('INSERT INTO')), false);
  const saved = await send_('S', '');
  assert.match(saved.upload, /^[0-9a-f-]{36}$/);
  assert.deepEqual([recorded.at(-1)!.includes(user), recorded.at(-1)!.includes('file_imported')], [true, true]);
});

test('a bank account is added and its mapping changed by the signed-in person', async () => {
  const post = (letter: string, path: string, body: object) =>
    send('POST', path, { ...json, cookie: `__Host-session=${letter.repeat(43)}` }, JSON.stringify(body));
  const mapping = `/api/bank/accounts/${bankAccount.id}/mapping`;
  assert.equal((await send('GET', '/api/bank/balances', { cookie: `__Host-session=${'E'.repeat(43)}` })).status, 200);
  const columns = { date: { column: 'D', format: 'YYYY-MM-DD' }, amount: 'A', description: ['P'] };
  const added = await post('F', '/api/bank/accounts', { code: '100', label: 'x', mapping: columns });
  const { id, firstDate } = JSON.parse(added.body);
  assert.deepEqual([added.status, firstDate], [200, '2026-04-01']);
  assert.deepEqual([user, 'bank_account_added', id].map((value) => recorded.at(-1)!.includes(value)), [true, true, true]);
  assert.deepEqual(codeOf(await post('B', '/api/bank/accounts', { code: 100, label: 'x' })), [400, 'bad_request']);
  const unmapped = await post('B', '/api/bank/accounts', { code: '1', label: 'x' });
  assert.deepEqual([codeOf(unmapped), JSON.parse(unmapped.body).error.details[0].code], [[400, 'refused'], 'bad_mapping']);
  assert.deepEqual(codeOf(await post('C', `/api/bank/accounts/${tenant}/mapping`, { mapping: columns })), [404, 'not_found']);
  const changed = await post('D', mapping, { mapping: columns });
  assert.deepEqual(JSON.parse(changed.body), { mapping: { skip: 0, ...columns } });
  assert.deepEqual([recorded.at(-1)!.includes(user), recorded.at(-1)!.includes('bank_mapping_changed')], [true, true]);
  const first = web;
  web = await start(database, {}, true, { jsonBytes: 1024 });
  const pounds = await post('1', '/api/bank/accounts', { code: '100', label: 'x', currency: 'GBP', mapping: columns });
  assert.deepEqual(JSON.parse(pounds.body).error.details, [{ code: 'currency' }]);
  assert.deepEqual(codeOf(await post('2', '/api/bank/accounts', { code: '100', label: 'x', currency: 1, mapping: columns })), [400, 'bad_request']);
  await web.close();
  web = first;
});

test('an upload is listed or removed and a line left out only by its own id', async () => {
  const session = (letter: string) => ({ cookie: `__Host-session=${letter.repeat(43)}` });
  const post = (letter: string, path: string, body: string) => send('POST', path, { ...json, ...session(letter) }, body);
  const uploads = `/api/bank/accounts/${bankAccount.id}/uploads`;
  assert.deepEqual(JSON.parse((await send('GET', uploads, session('G'))).body), { uploads: [], next: null });
  assert.deepEqual(codeOf(await send('GET', `/api/bank/accounts/${tenant}/uploads`, session('G'))), [404, 'not_found']);
  assert.deepEqual(codeOf(await send('GET', `${uploads}?before=2`, session('J'))), [400, 'bad_request']);
  assert.deepEqual(codeOf(await post('H', `/api/bank/uploads/${tenant}/remove`, '{}')), [400, 'refused']);
  const excluded = `/api/bank/lines/${bankLine.id}/excluded`;
  assert.deepEqual(codeOf(await post('H', excluded, '{"reason":5}')), [400, 'bad_request']);
  assert.deepEqual(codeOf(await post('K', excluded, '{"reason":""}')), [400, 'refused']);
  assert.deepEqual(JSON.parse((await post('K', excluded, '{"reason":null}')).body), { reason: null });
  assert.deepEqual(JSON.parse((await post('I', excluded, '{"reason":"twice"}')).body), { reason: 'twice' });
  assert.deepEqual([user, 'line_excluded', bankLine.id].map((value) => recorded.at(-1)!.includes(value)), [true, true, true]);
});

test('invoices and bills are listed, and one is found only by its own id', async () => {
  const session = (letter: string) => ({ cookie: `__Host-session=${letter.repeat(43)}` });
  for (const [letter, path] of [['L', '/api/sales/invoices'], ['M', '/api/purchases/bills']]) {
    assert.deepEqual(JSON.parse((await send('GET', path, session(letter))).body), { documents: [], next: null });
    assert.deepEqual(codeOf(await send('GET', `${path}?before=2`, session(letter))), [400, 'bad_request']);
    const other = session(letter === 'L' ? 'N' : 'O');
    assert.deepEqual(codeOf(await send('GET', `${path}/x`, other)), [404, 'not_found']);
    assert.deepEqual(codeOf(await send('GET', `${path}/${tenant}`, other)), [404, 'not_found']);
  }
});

test('a bill number is refused unless it is a few printable characters for a bill', async () => {
  let asked = 0;
  const add = async (id: string, body: string) => {
    const own = { ...json, cookie: `__Host-session=${`number${asked++}`.padEnd(43, '_')}` };
    return codeOf(await send('POST', `/api/purchases/bills/${id}/number`, own, body));
  };
  for (const body of ['{}', '{"number":7}', '{"number":"  "}', JSON.stringify({ number: 'x'.repeat(51) })]) {
    assert.deepEqual(await add(tenant, body), [400, 'bad_request'], body);
  }
  assert.deepEqual(await add('x', '{"number":"A1"}'), [404, 'not_found']);
});

test('a repeating bill is stored, changed and stopped, and reading the drafts makes none', async () => {
  const id = '0b6a1d9e-8f3c-4a1b-9c2d-3e4f5a6b7c8d';
  const other = '1b6a1d9e-8f3c-4a1b-9c2d-3e4f5a6b7c8d';
  const fields = { supplier: 'Example Supplier', currency: 'NZD', lines: [{ account: '400', amount: '100' }], day: 1, everyMonths: 1 };
  const recent = { ...fields, id, first: new Date(Date.now() - 100 * 86_400_000).toISOString().slice(0, 10) };
  const stored = { ...recent, reference: null, note: null, last: null, dueDays: null, revision: 1, nextFrom: recent.first, stopped: false };
  const stopped = '2b6a1d9e-8f3c-4a1b-9c2d-3e4f5a6b7c8d';
  const now = new Date();
  const monthsBack = (months: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - months, 1)).toISOString().slice(0, 10);
  const repeats = {
    query: async (text: string, values?: unknown[]) => {
      if (values?.[1] === stopped) return { rows: [{ ...stored, id: stopped, stopped: true }] };
      if (text.includes('FROM bill_repeats')) return { rows: values![1] === other ? [] : text.includes('FOR UPDATE') || text.includes('ORDER BY') ? [stored] : [], rowCount: 0 };
      if (text.startsWith('UPDATE bill_repeats SET stopped_at')) return { rows: [], rowCount: values![1] === id ? 1 : 0 };
      return client.query(text, values);
    },
  };
  await web.close();
  web = await start({ ...database, withTenant: async (_tenant: string, work: (given: typeof repeats) => unknown) => work(repeats) }, undefined, undefined, { jsonBytes: 1024, apiPerSession: 30 });
  const post = (path: string, body: object) => send('POST', path, { ...signedIn, ...json }, JSON.stringify(body));
  const details = (answer: Answer) => JSON.parse(answer.body).error.details.map(({ code }: { code: string }) => code);
  const answered = (answer: Answer) => [answer.status, JSON.parse(answer.body).revision];
  const drafted = () => recorded.filter((values) => values.includes('bill_drafted') && values.includes(user)).length;
  try {
    assert.deepEqual(codeOf(await post('/api/purchases/repeats', { ...recent, day: 32 })), [400, 'bad_request']);
    assert.deepEqual(codeOf(await post('/api/purchases/repeats', { ...recent, past: 'yes' })), [400, 'bad_request']);
    const unknown = { ...recent, id: other };
    assert.deepEqual(details(await post('/api/purchases/repeats', unknown)), ['repeat_past']);
    assert.deepEqual(details(await post('/api/purchases/repeats', { ...unknown, first: '2000-01-01' })), ['repeat_too_far']);
    assert.deepEqual(details(await post('/api/purchases/repeats', { ...unknown, first: monthsBack(59) })), ['repeat_past']);
    assert.deepEqual(details(await post('/api/purchases/repeats', { ...unknown, first: monthsBack(60) })), ['repeat_too_far']);
    assert.deepEqual(answered(await post('/api/purchases/repeats', { ...unknown, past: true })), [200, 1]);
    assert.deepEqual(codeOf(await post(`/api/purchases/repeats/${stopped}`, { ...recent, revision: 1 })), [409, 'conflict']);

    const change = { ...recent, day: 2 };
    assert.deepEqual(codeOf(await post(`/api/purchases/repeats/${id}`, change)), [400, 'bad_request']);
    assert.deepEqual(codeOf(await post(`/api/purchases/repeats/${id}`, { ...change, revision: 1, past: true })), [400, 'bad_request']);
    assert.deepEqual(codeOf(await post(`/api/purchases/repeats/${id}`, { ...change, revision: 2 })), [409, 'conflict']);
    assert.deepEqual(answered(await post(`/api/purchases/repeats/${id}`, { ...change, revision: 1 })), [200, 2]);
    assert.equal(JSON.parse((await send('GET', '/api/purchases/repeats', signedIn)).body).repeats[0].id, id);
    assert.equal((await post(`/api/purchases/repeats/${id}/stop`, {})).status, 200);
    assert.deepEqual(codeOf(await post(`/api/purchases/repeats/${other}/stop`, {})), [404, 'not_found']);

    const before = drafted();
    assert.ok(before > 0);
    assert.equal((await send('GET', '/api/purchases/drafts', signedIn)).status, 200);
    assert.equal(drafted(), before);
  } finally {
    await web.close();
    web = await start(database);
  }
});

test('a comparison answers the matching and the accounts, and refuses what it cannot read', async () => {
  const path = '/api/reports/compare';
  const session = (letter: string) => ({ cookie: `__Host-session=${letter.repeat(43)}` });
  const post = (letter: string, target: string, body: string, type = 'text/csv') =>
    send('POST', target, { ...json, ...session(letter), 'content-type': type }, body);
  assert.deepEqual(codeOf(await post('1', `${path}?date=2026-03-31`, 'a')), [503, 'reports_not_set_up']);
  const matching = { code: 'Code', amount: 'Value' };
  const held = {
    query: async (text: string) => {
      if (text.startsWith('SELECT matching')) return { rows: [{ matching }] };
      if (text.startsWith('SELECT ledger_id')) return { rows: [{ ledgerId: 'ledger', currency: 'NZD' }] };
      if (text.startsWith('SELECT a.id, a.code')) return { rows: [undefined, 'tax', 'tax_pending'].map((role, at) => ({ ...accounts[0], code: `10${at}`, role, ledgerAccount: `ledger-10${at}` })) };
      return client.query(text);
    },
  };
  const first = web;
  web = await start({ ...database, withTenant: async (_: string, work: (client: object) => unknown) => work(held) });
  try {
    assert.deepEqual(JSON.parse((await send('GET', path, session('2'))).body), { matching, accounts: ['100', '101', '102'].map((code) => ({ code, name: 'Bank' })), gst: ['101', '102'] });
  } finally {
    await web.close();
  }
  web = await start(database, asTheLedger({}));
  try {
    assert.deepEqual(codeOf(await post('3', `${path}/matching`, 'a')), [415, 'unsupported_media_type']);
    assert.deepEqual(codeOf(await post('3', `${path}/matching`, '{}', 'application/json')), [400, 'refused']);
    assert.deepEqual(codeOf(await post('4', `${path}?date=soon`, 'a')), [400, 'bad_request']);
    assert.deepEqual(codeOf(await post('6', `${path}/gst-return`, 'a')), [415, 'unsupported_media_type']);
    assert.deepEqual(codeOf(await post('6', `${path}/gst-return`, '{"periodEnd":"soon"}', 'application/json')), [400, 'bad_request']);
    assert.deepEqual(codeOf(await post('4', `${path}?date=2026-03-31`, '{}', 'application/json')), [415, 'unsupported_media_type']);
    const unnamed = JSON.parse((await post('5', `${path}?date=2026-03-31`, 'a')).body).error;
    assert.deepEqual(unnamed.details.map(({ code }: { code: string }) => code), ['no_matching']);
    assert.deepEqual(codeOf(await post('7', `${path}/entries?date=soon&codes=100`, 'a')), [400, 'bad_request']);
    assert.deepEqual(codeOf(await post('7', `${path}/entries?date=2026-03-31&codes=100`, '{}', 'application/json')), [415, 'unsupported_media_type']);
    const long = 'a'.repeat(300_000);
    assert.equal((await post('b', `${path}?date=2026-03-31`, long)).status, 413);
    const taken = JSON.parse((await post('c', `${path}/entries?date=2026-03-31&codes=100`, long)).body).error;
    assert.deepEqual(taken.details.map(({ code }: { code: string }) => code), ['no_matching']);
  } finally {
    await web.close();
    web = first;
  }
});

test('entries are paired once at a time for a tenant, and the place is given back', { timeout: 5000 }, async () => {
  const path = '/api/reports/compare/entries?date=2026-03-31&codes=100';
  const post = (letter: string) => send('POST', path, { ...json, cookie: `__Host-session=${letter.repeat(43)}`, 'content-type': 'text/csv' }, 'a');
  const reading = Promise.withResolvers<void>();
  const answered = Promise.withResolvers<{ rows: never[] }>();
  const held = {
    query: async (text: string) => {
      if (text.startsWith('SELECT matching')) return { rows: [{ matching: { code: 'Code', amount: 'Value', entries: { account: 'Code', amount: 'Value', date: { column: 'Date', format: 'YYYY-MM-DD' } } } }] };
      if (!text.startsWith('SELECT ledger_id')) return client.query(text);
      reading.resolve();
      return answered.promise;
    },
  };
  const first = web;
  web = await start({ ...database, withTenant: async (_: string, work: (client: object) => unknown) => work(held) }, asTheLedger({}));
  try {
    const paired = post('d');
    assert.equal(await Promise.race([reading.promise.then(() => 'reading'), paired.then(({ status, body }) => `${status} ${body}`)]), 'reading');
    const other = await post('e');
    assert.deepEqual([...codeOf(other), other.headers['retry-after']], [429, 'too_many_requests', '30']);
    answered.resolve({ rows: [] });
    assert.notEqual((await paired).status, 429);
    const again = await post('f');
    assert.notEqual(again.status, 429, again.body);
  } finally {
    await web.close();
    web = first;
  }
});

test('a reconciliation file takes the tenant its one place, and gives it back', { timeout: 5000 }, async () => {
  const path = `/api/reports/bank-reconciliation/export?account=${bankAccount.id}&date=2026-03-31`;
  const get = (letter: string) => send('GET', path, { cookie: `__Host-session=${letter.repeat(43)}` });
  const reading = Promise.withResolvers<void>();
  const answered = Promise.withResolvers<{ rows: never[] }>();
  const held = {
    query: async (text: string) => {
      if (!text.startsWith('SELECT ledger_id')) return client.query(text);
      reading.resolve();
      return answered.promise;
    },
  };
  const first = web;
  web = await start({ ...database, withTenant: async (_: string, work: (client: object) => unknown) => work(held) }, asTheLedger({}));
  try {
    const file = get('d');
    assert.equal(await Promise.race([reading.promise.then(() => 'reading'), file.then(({ status, body }) => `${status} ${body}`)]), 'reading');
    const other = await get('e');
    assert.deepEqual([...codeOf(other), other.headers['retry-after']], [429, 'too_many_requests', '30']);
    answered.resolve({ rows: [] });
    assert.notEqual((await file).status, 429);
    assert.notEqual((await get('f')).status, 429);
  } finally {
    await web.close();
    web = first;
  }
});

test('the GST return is compared for the tenant of the session, over the periods not recorded', async () => {
  const path = '/api/reports/compare/gst-return';
  const cookie = `__Host-session=${'7'.repeat(43)}`;
  const tenants = new Set<unknown>();
  const answers: [string, object[]][] = [
    ['SELECT country FROM books', [{ country: 'NZ' }]],
    ['SELECT starts_on::text AS "startsOn", month', [{ startsOn: '1900-01-01', balanceMonth: 3 }]],
    ['SELECT r.id, s.starts_on', [{ id: 'r', startsOn: '2026-04-01', registered: true, basis: 'payments', filingMonths: 6, cycleEndMonth: 3, rounding: 'per_line' }]],
    ['SELECT time_zone', [{ zone: 'Pacific/Auckland' }]],
    ['SELECT DISTINCT ON (r.period_end)', [{ start: '2026-04-01', end: '2026-09-30', boxes: null }]],
    ['SELECT count(*)::int AS count FROM bank_lines', [{ count: 0 }]],
    ['SELECT ledger_id', [{ ledgerId: 'ledger', currency: 'NZD' }]],
  ];
  const registered = {
    query: async (text: string) => {
      if (/sessions|FROM users/.test(text)) return client.query(text);
      return { rows: answers.find(([start]) => text.startsWith(start))?.[1] ?? [] };
    },
  };
  const first = web;
  web = await start({ ...database, withTenant: async (id: string, work: (client: object) => unknown) => (tenants.add(id), work(registered)) });
  try {
    const { periods } = JSON.parse((await send('GET', path, { cookie })).body);
    assert.deepEqual([periods.at(-1).start, periods.at(-1).end], ['2026-10-01', '2027-03-31']);
    const asked = JSON.stringify({ periodEnd: '2027-03-31', boxes: '5=1.00,11=0,15=0' });
    const answer = JSON.parse((await send('POST', path, { ...json, cookie }, asked)).body);
    assert.deepEqual(answer.differences, [{ box: '5', theirs: '100', ours: '0', small: false }]);
    assert.deepEqual([...tenants], [tenant]);
  } finally {
    await web.close();
    web = first;
  }
});

test('a position without a rate names each currency that has none', async () => {
  const moved = ['USD', 'EUR'].map((currency) => ({ code: '190', name: currency, currency, balance: '100', carried: '160' }));
  const held = {
    query: async (text: string) => {
      if (text.startsWith('SELECT ledger_id')) return { rows: [{ ledgerId: 'ledger', currency: 'NZD' }] };
      if (text.startsWith('SELECT a.code, a.name, m.currency')) return { rows: moved };
      return client.query(text);
    },
  };
  const first = web;
  web = await start({ ...database, withTenant: async (_: string, work: (client: object) => unknown) => work(held) });
  try {
    const answer = await send('GET', '/api/fx/position?date=2026-03-31', signedIn);
    assert.deepEqual(codeOf(answer), [400, 'refused']);
    assert.deepEqual(JSON.parse(answer.body).error.details, [
      { code: 'no_rate', value: 'USD' },
      { code: 'no_rate', value: 'EUR' },
    ]);
  } finally {
    await web.close();
    web = first;
  }
});

test('a coding plan and a waiting proposal name the currency that has no rate', async () => {
  const line = { account: bankAccount.id, bank: 'a1', date: '2026-04-02', amount: '-300', currency: 'USD', version: 1, home: 'NZD', excluded: null };
  const parts = [{ account: '100', amount: '-3.00' }];
  const proposal = { id: 'p1', plan: 'x', parts, connection: connection.id, expires: connection.ends, line: bankLine.id, ...line };
  const held = {
    query: async (text: string, values?: unknown[]) => {
      if (text.startsWith('SELECT l.bank_account_id AS account, b.account_id')) return { rows: [line] };
      if (text.startsWith('SELECT p.id, p.plan')) return { rows: [proposal] };
      if (text.startsWith('SELECT a.id, a.code, a.name')) return { rows: [...accounts, { id: 'a3', code: '800', name: 'Exchange', type: 'asset', role: 'fx_clearing' }] };
      if (text.includes('FROM bank_matches')) return { rows: [] };
      return client.query(text, values);
    },
  };
  const first = web;
  web = await start({ ...database, withTenant: async (_: string, work: (client: object) => unknown) => work(held) });
  try {
    const planned = await send('POST', `/api/bank/lines/${bankLine.id}/coding/plan`, { ...json, ...signedIn }, JSON.stringify({ parts }));
    assert.deepEqual(JSON.parse(planned.body).error.details, [{ code: 'no_rate', value: 'USD' }]);
    const waiting = await send('GET', '/api/proposals', signedIn);
    assert.equal(JSON.parse(waiting.body).proposals[0].problems[0].value, 'USD', waiting.body);
    for (const [path, body] of [['conversion/plan', '{}'], ['conversion', JSON.stringify({ other: bankLine.id })]]) {
      const answer = await send('POST', `/api/bank/lines/${bankLine.id}/${path}`, { ...json, cookie: `__Host-session=${'w'.repeat(43)}` }, body);
      assert.deepEqual(codeOf(answer), [400, 'bad_request'], path);
    }
  } finally {
    await web.close();
    web = first;
  }
});

test('a coding needs its parts and its plan, and a line of the tenant', async () => {
  const path = `/api/bank/lines/${bankAccount.id}/coding`;
  const post = (letter: string, path: string, body: string, type = 'application/json') => {
    const cookie = `__Host-session=${letter.repeat(43)}`;
    return send('POST', path, { ...json, cookie, 'content-type': type }, body);
  };
  assert.deepEqual(codeOf(await post('Q', `${path}/plan`, '{"parts":[]}')), [400, 'refused']);
  const unplanned = '{"parts":[{"account":"1","amount":"1"}]}';
  assert.deepEqual(codeOf(await post('Q', `${path}/plan?bookOn=soon`, unplanned)), [400, 'bad_request']);
  const unbooked = '{"parts":[{"account":"1","amount":"1"}],"plan":"x"}';
  assert.deepEqual(codeOf(await post('7', `${path}?bookOn=soon`, unbooked)), [400, 'bad_request']);
  assert.deepEqual(codeOf(await post('X', path, unplanned)), [400, 'bad_request']);
  assert.deepEqual(codeOf(await post('X', `/api/proposals/${randomUUID()}/confirm`, '{}')), [400, 'bad_request']);
  assert.deepEqual(codeOf(await post('8', `/api/proposals/${randomUUID()}/confirm?bookOn=soon`, '{"plan":"x"}')), [400, 'bad_request']);
  assert.deepEqual(codeOf(await post('Z', `${path}/plan`, 'a', 'text/csv')), [415, 'unsupported_media_type']);
  const unknown = await send('GET', path, { cookie: `__Host-session=${'V'.repeat(43)}` });
  assert.deepEqual(codeOf(unknown), [404, 'not_found']);
  assert.deepEqual(codeOf(await post('Y', `${path}/undo`, '{}')), [400, 'bad_request']);
  const unnamed = await send('GET', '/api/bank/lines/1/choices', { cookie: `__Host-session=${'V'.repeat(43)}` });
  assert.deepEqual(codeOf(unnamed), [404, 'not_found']);
});

test('held invoices are listed, and resolving one needs its id, content and a note', async () => {
  const session = (letter: string) => ({ cookie: `__Host-session=${letter.repeat(43)}` });
  const post = (letter: string, action: string, body: string) =>
    send('POST', `/api/invoices/held/${action}`, { ...json, ...session(letter) }, body);
  const content = 'a'.repeat(64);
  const first = web;
  web = await start(database, {}, true, { jsonBytes: 1024 });
  const listed = await send('GET', '/api/invoices/held', session('1'));
  assert.deepEqual(JSON.parse(listed.body), { openDay: null, startDay: null, invoices: [], next: null, leftOut: { count: 0, invoices: [] } });
  assert.deepEqual(codeOf(await send('GET', '/api/invoices/held?after=a&after=b', session('1'))), [400, 'bad_request']);
  assert.deepEqual(codeOf(await post('2', 'release', '{"invoice":"a"}')), [400, 'bad_request']);
  assert.deepEqual(codeOf(await post('2', 'dismiss', `{"content":"${content}","note":"x"}`)), [400, 'bad_request']);
  assert.deepEqual(codeOf(await post('3', 'dismiss', `{"invoice":"a","content":"${content}","note":""}`)), [400, 'refused']);
  assert.deepEqual(codeOf(await post('3', 'release', `{"invoice":"a","content":"${content}","note":"x"}`)), [409, 'conflict']);
  await web.close();
  const body = JSON.stringify({ invoice: { number: 'INV-1', billing_date: '2026-03-01', total: null }, payments: [] });
  let reason = 'PERIOD_CLOSED';
  const closed = {
    query: async (text: string, values?: unknown[]) => {
      if (text.startsWith('SELECT DISTINCT ON (s.source_id)')) return { rows: [{ id: 'a', content, reason, body }] };
      if (text.startsWith('SELECT posting_date::text AS date FROM postings')) return { rows: [{ date: '2026-04-30' }] };
      if (text.startsWith('SELECT to_date')) return { rows: [{ through: '2026-03-31' }] };
      return client.query(text, values);
    },
  };
  web = await start({ ...database, withTenant: async (_tenant: string, work: (held: typeof client) => unknown) => work(closed) });
  assert.equal(JSON.parse((await send('GET', '/api/invoices/held', session('1'))).body).openDay, '2026-04-01');
  reason = 'BEFORE_OPENING_UNMATCHED';
  assert.equal(JSON.parse((await send('GET', '/api/invoices/held', session('1'))).body).startDay, '2026-05-01');
  reason = 'PERIOD_CLOSED';
  const undated = `{"invoice":"a","content":"${content}","note":"x","bookOn":"soon"}`;
  assert.deepEqual(codeOf(await post('3', 'release', undated)), [400, 'bad_request']);
  await web.close();
  web = first;
});

test('a server that only reads the ledger is given no sender', async () => {
  const { sendPending } = await built('web/books.controller.js');
  const first = web;
  for (const [delivers, sends] of [[true, 'function'], [false, 'object']] as const) {
    web = await start(database, {}, delivers);
    const sender = (web.app as unknown as { get: (token: unknown, options: object) => unknown }).get(sendPending, { strict: false });
    assert.equal(typeof sender, sends);
    await web.close();
  }
  web = first;
});

test('the sender asks for nothing to deliver for a business the installation does not serve', async () => {
  const { sendPending } = await built('web/books.controller.js');
  const first = web;
  const asked: boolean[] = [];
  for (const served of [tenant, user]) {
    let reads = 0;
    const watched = { ...database, withTenant: async (given: string, work: (held: typeof client) => unknown) => ((reads += 1), database.withTenant(given, work)) };
    web = await start(watched, {}, true, { tenant: served });
    const sender = (web.app as unknown as { get: (token: unknown, options: object) => (given: string) => Promise<unknown> }).get(sendPending, { strict: false });
    await sender(tenant);
    asked.push(reads > 0);
    await web.close();
  }
  web = first;
  assert.deepEqual(asked, [true, false]);
});

test('a report reads the books of the tenant of the session, and needs a ledger', async () => {
  const path = `/api/reports/trial-balance?date=2026-03-31&tenant=${user}`;
  const session = (letter: string) => ({ cookie: `__Host-session=${letter.repeat(43)}` });
  assert.deepEqual(codeOf(await send('GET', path, session('r'))), [503, 'reports_not_set_up']);

  const asked: string[] = [];
  const held = {
    query: async (text: string) => {
      if (text.startsWith('SELECT ledger_id')) return { rows: [{ ledgerId: 'ledger', currency: 'NZD' }] };
      if (text.startsWith('SELECT a.id, a.code')) return { rows: [{ ...accounts[0], ledgerAccount: 'ledger-100' }] };
      if (text.startsWith('SELECT country')) return { rows: [{ country: 'NZ' }] };
      if (text.startsWith('SELECT count(*)::int AS lines')) return { rows: [{ lines: 0 }] };
      if (text.includes('WHERE open')) return { rows: [{ id: 'd', kind: 'invoice', number: 'INV-1', party: 'Someone', date: '2026-03-01', dueDate: null, currency: 'NZD', total: '300', paid: '100', notBooked: '0' }] };
      if (text.startsWith('SELECT time_zone'))
        return { rows: [text.includes('AS "timeZone"') ? { timeZone: 'UTC' } : { zone: 'UTC' }] };
      if (text.startsWith('SELECT starts_on')) return { rows: [{ startsOn: '2000-01-01', balanceMonth: 3 }] };
      if (/^SELECT (external_id|entry_id|r\.id|p\.posting_date|p\.entry_id)/.test(text)) return { rows: [] };
      return client.query(text);
    },
  };
  const reading = {
    ...database,
    withTenant: async (given: string, work: (client: object) => unknown) => {
      asked.push(given);
      return work(held);
    },
  };
  const row = { account_id: 'ledger-100', external_id: 'k', currency: 'NZD', debits: '5', credits: '0' };
  const line = { entry_id: 'e', entry_external_id: 'k', posting_date: '2026-03-31', side: 'SIDE_DEBIT' };
  let more = '';
  const paged: (string | undefined)[] = [];
  const first = web;
  web = await start(reading, asTheLedger({
    getBalance: async (given: string) => {
      asked.push(given);
      return { totals: [{ currency: 'NZD', debits: '2', credits: '7' }], final: false, locked_through: '' };
    },
    getTrialBalance: async (given: string) => {
      asked.push(given);
      return { rows: [row], final: false, locked_through: '' };
    },
    listAccountLines: async (given: string, _: string, __: string, wanted: { page_token?: string }) => {
      asked.push(given);
      paged.push(wanted.page_token);
      return { lines: [{ ...line, amount: '5', currency: 'NZD' }], next_page_token: more, final: true };
    },
  }));
  try {
    const unkept = await send('GET', '/api/reports/year-end/export?version=nope', session('s'));
    assert.deepEqual([...codeOf(unkept), JSON.parse(unkept.body).error.details], [400, 'refused', [{ code: 'no_version' }]]);
    const balance = JSON.parse((await send('GET', path, session('s'))).body);
    assert.deepEqual([balance.accounts[0].code, balance.totals[0].debits.amount], ['100', '5']);
    const answer = await send('GET', path.replace('?', '/export?'), session('t'));
    assert.match(answer.headers['content-type']!, /^text\/csv/);
    assert.equal(answer.headers['content-disposition'], 'attachment; filename="trial-balance.csv"');
    assert.match(answer.body, /\r\n100,Bank,asset,NZD,0\.05,,.*\r\n,Total,,NZD,0\.05,0\.00,/);

    const lines = '/api/reports/account-lines?code=100&from=2026-01-01&to=2026-03-31';
    const page = JSON.parse((await send('GET', lines, session('u'))).body);
    assert.deepEqual([page.lines[0].debit.amount, page.balanceAtEnd[0].credit.amount], ['5', '5']);
    more = 'after';
    assert.equal(JSON.parse((await send('GET', `${lines}&page=before`, session('x'))).body).next, 'after');
    assert.equal(paged.at(-1), 'before');
    more = '';
    const exported = lines.replace('?', '/export?');
    assert.match((await send('GET', exported, session('v'))).body, /2026-03-31,100,Bank,k,e,NZD,0\.05,,/);
    const whole = await send('GET', '/api/reports/general-ledger/export?from=2026-01-01&to=2026-03-31', session('f'));
    assert.equal(whole.headers['content-disposition'], 'attachment; filename="general-ledger.csv"');
    assert.match(whole.body, /\r\n2026-03-31,100,Bank,,,,0\.05,,NZD,0\.05,e,.*debits and credits differ.*\r\n/);
    more = 'again';
    const tooLarge = await send('GET', exported, session('w'));
    assert.deepEqual([...codeOf(tooLarge), tooLarge.headers['content-disposition']], [413, 'too_large', undefined]);
    const tooLong = await send('GET', '/api/reports/general-ledger/export?from=2026-01-01&to=2026-03-31', session('g'));
    assert.deepEqual(codeOf(tooLong), [413, 'too_large']);

    const profit = '/api/reports/profit-and-loss?from=2026-01-01&to=2026-03-31&compare=true';
    const found = JSON.parse((await send('GET', profit, session('y'))).body);
    assert.deepEqual([found.to, found.comparedWith.to], ['2026-03-31', '2025-03-31']);
    const sheet = await send('GET', profit.replace('?', '/export?'), session('z'));
    assert.equal(sheet.headers['content-disposition'], 'attachment; filename="profit-and-loss.csv"');
    const monthly = JSON.parse((await send('GET', `${profit}&byMonth=true`, session('m'))).body);
    assert.deepEqual([monthly.months.length, monthly.months[0].to], [3, '2026-01-31']);
    const added = monthly.netProfit.months.reduce((all: bigint, { amount }: { amount: string }) => all + BigInt(amount), 0n);
    assert.deepEqual([monthly.netProfit.months.length, String(added)], [3, monthly.netProfit.amount.amount]);
    const long = profit.replace('to=2026-03-31', 'to=2027-01-31');
    assert.match((await send('GET', `${long}&byMonth=true`, session('n'))).body, /"too_many_months"/);
    const unasked = JSON.parse((await send('GET', '/api/reports/profit-and-loss', session('d'))).body);
    assert.match(unasked.from, /-04-01$/);
    assert.equal(unasked.to, new Date().toISOString().slice(0, 10));
    for (const half of ['from=2026-01-01', 'to=2026-03-31']) {
      const answer = await send('GET', `/api/reports/profit-and-loss?${half}`, session('e'));
      assert.deepEqual(codeOf(answer), [400, 'bad_request']);
    }
    const balances = '/api/reports/balance-sheet?date=2026-03-31&compare=true';
    const position = JSON.parse((await send('GET', balances, session('x'))).body);
    assert.deepEqual([position.date, position.sections[0].amount.amount], ['2026-03-31', '5']);
    const printed = await send('GET', balances.replace('?', '/export?'), session('v'));
    assert.equal(printed.headers['content-disposition'], 'attachment; filename="balance-sheet.csv"');
    const answered = await send('GET', '/api/reports/owed?date=2026-03-31', session('o'));
    const owing = JSON.parse(answered.body);
    const [contact] = owing.receivable.contacts;
    assert.deepEqual([owing.date, contact.name, contact.documents[0].owing.amount], ['2026-03-31', 'Someone', '200']);
    const aged = await send('GET', '/api/reports/owed/export?date=2026-03-31', session('p'));
    assert.equal(aged.headers['content-disposition'], 'attachment; filename="owed.csv"');
    assert.match(aged.body, /owed to us,Someone,INV-1,2026-03-01,,NZD,,2\.00,,,,2\.00,0\.00,/);
    assert.deepEqual(codeOf(await send('GET', '/api/reports/owed?date=soon', session('o'))), [400, 'bad_request']);
    for (const unfit of ['date=soon', 'date=2026-03-31&compare=yes']) {
      const answer = await send('GET', `/api/reports/balance-sheet?${unfit}`, session('k'));
      assert.deepEqual(codeOf(answer), [400, 'bad_request']);
    }
    const chosen = await send('POST', '/api/reports/lines', { ...json, ...session('y') }, '{"code":"100"}');
    assert.deepEqual(codeOf(chosen), [400, 'bad_request']);
    assert.ok(asked.length > 1 && asked.every((given) => given === tenant), asked.join());
  } finally {
    await web.close();
    web = first;
  }
});

test('rates are read by currency, and a file is checked before anything is written', async () => {
  const session = (letter: string) => ({ cookie: `__Host-session=${letter.repeat(43)}` });
  const read = (letter: string, query: string) => send('GET', `/api/rates${query}`, session(letter));
  assert.deepEqual(JSON.parse((await read('i', '?currency=USD')).body), {
    rates: [{ currency: 'USD', date: '2026-04-02', quote: 'home_per_foreign', rate: '1.6', source: 'typed' }],
    next: null,
  });
  assert.deepEqual(codeOf(await read('i', '?currency=GBP')), [400, 'bad_request']);
  assert.deepEqual(codeOf(await read('j', '?currency=USD&before=soon')), [400, 'bad_request']);
  await read('j', '?currency=EUR&before=2026-04-01');
  assert.deepEqual(asked, [['USD', null], ['EUR', '2026-04-01']]);
  const post = (letter: string, query: string, row: string) => {
    const headers = { ...json, ...session(letter), 'content-type': 'text/csv' };
    return send('POST', `/api/rates/import${query}`, headers, `date,currency,quote,rate,source\n${row}\n`);
  };
  writes.length = 0;
  const checked = await post('k', '?dryRun=true', '2026-04-02,USD,home_per_foreign,1.55,a');
  const was = { quote: 'home_per_foreign', rate: '1.6', source: 'typed' };
  const replaced = { currency: 'USD', date: '2026-04-02', quote: 'home_per_foreign', rate: '1.55', source: 'a', was };
  assert.deepEqual(JSON.parse(checked.body), { added: 1, corrected: 1, replaces: [replaced], unchanged: 0 });
  const moved = '2026-04-03,USD,home_per_foreign,2,a';
  const held = await post('m', '?dryRun=true', moved);
  assert.deepEqual(JSON.parse(held.body).error.details, [{ code: 'rate_change', row: 2, column: 'rate' }]);
  const confirmed = await post('m', '?dryRun=true&confirm=true', moved);
  assert.deepEqual(JSON.parse(confirmed.body), { added: 1, corrected: 0, replaces: [], unchanged: 0 });
  assert.deepEqual(writes, []);
  const stored = await post('n', '?confirm=true', moved);
  assert.deepEqual(JSON.parse(stored.body), { added: 1, corrected: 0, replaces: [], unchanged: 0 });
  assert.deepEqual(writes.slice(1), ['INSERT INTO rates', 'INSERT INTO events']);
  const wild = await post('k', '?confirm=true', '2026-04-02,USD,home_per_foreign,16,a');
  assert.deepEqual(JSON.parse(wild.body).error.details, [{ code: 'rate_range', row: 2, column: 'rate' }]);
  assert.deepEqual(codeOf(await post('l', '?confirm=yes', '')), [400, 'bad_request']);
});

test('connections are listed and withdrawn by their id', async () => {
  const first = web;
  web = await start(database);
  try {
    const own = { ...json, cookie: `__Host-session=${'T'.repeat(43)}` };
    const path = '/api/assistants/connections';
    const { resources, issued, ends, ...named } = connection;
    assert.deepEqual(JSON.parse((await send('GET', path, own)).body), {
      address: null,
      connections: [{ ...named, yours: true, levels: {}, scopes: ['books.reports', 'books.bank'], allowed: '1970-01-01T00:16:40.000Z', ends: ends.toISOString() }],
    });
    assert.equal((await send('DELETE', `${path}/${connection.id}`, { ...own, cookie: `__Host-session=${'S'.repeat(43)}` })).status, 204);
    assert.deepEqual(recorded.at(-1)!.slice(3, 9), [user, null, 'assistant_withdrawn', bankAccount.id, 'by_user', user]);
    for (const [name, id] of [['R', 'cd'.repeat(32)], ['Q', 'no-id']] as const) {
      const other = { ...own, cookie: `__Host-session=${name.repeat(43)}` };
      assert.deepEqual(codeOf(await send('DELETE', `${path}/${id}`, other)), [404, 'not_found'], id);
    }
  } finally {
    await web.close();
    web = first;
  }
});

test('a request to allow an assistant is forwarded to its page and answered only to its own browser', async (t) => {
  const asking = '/api/assistants/requests/abc';
  assert.deepEqual(codeOf(await send('GET', asking)), [404, 'not_found']);
  const other = await start(database, undefined, undefined, { assistants: { clientHosts: ['assistant.example'] } });
  const port = web.port;
  t.after(async () => {
    await other.close();
    web.port = port;
  });
  web.port = other.port;
  const forwarded = await send('GET', asking);
  assert.deepEqual([forwarded.status, forwarded.headers.location], [302, '/assistants/allow/abc']);
  assert.deepEqual(codeOf(await send('GET', '/api/assistants/requests/a.b')), [404, 'not_found']);
  assert.deepEqual(codeOf(await send('GET', `${asking}/details`)), [401, 'unauthorized']);
  const as = (letter: string) => ({ ...json, cookie: `__Host-session=${letter.repeat(43)}` });
  assert.deepEqual(codeOf(await send('GET', `${asking}/details`, as('e'))), [404, 'not_found']);
  assert.deepEqual(codeOf(await send('POST', `${asking}/cancel`, as('f'), '{}')), [404, 'not_found']);
  assert.deepEqual(codeOf(await send('POST', `${asking}/allow`, as('g'), '{}')), [400, 'bad_request']);
  assert.equal(JSON.parse((await send('GET', '/api/assistants/connections', as('h'))).body).address, 'https://localhost/api/mcp');
});

test('the routes offered as tools book nothing', async () => {
  const { offeredKey } = await built('web/offered.js');
  const offered = routes().flatMap(({ method, path, handler, type }) => {
    const offer = Reflect.getMetadata(offeredKey, handler) as { tool: string } | undefined;
    if (!offer) return [];
    const declared = Object.keys((offer as unknown as { input: { properties: object } }).input.properties);
    for (const [key, { data }] of Object.entries(Reflect.getMetadata('__routeArguments__', type, handler.name) as Record<string, { data?: string }>)) {
      const kind = Number(key.split(':')[0]);
      assert.ok(kind === 0 || kind === 3 || kind === 4 || kind === 5, `${offer.tool} takes what a tool cannot give`);
      assert.ok(data === undefined || declared.includes(data), `${offer.tool} does not declare ${data}`);
    }
    return [[offer.tool, `${method} ${path}`]];
  });
  assert.deepEqual(offered.sort(), [
    ['account_lines', 'GET /api/reports/account-lines'],
    ['balance_sheet', 'GET /api/reports/balance-sheet'],
    ['coding_choices', 'GET /api/bank/lines/:line/choices'],
    ['list_accounts', 'GET /api/accounts'],
    ['list_bank_accounts', 'GET /api/bank/accounts'],
    ['list_bank_lines', 'GET /api/bank/accounts/:id/lines'],
    ['list_refused_bookings', 'GET /api/postings/refused/brief'],
    ['prepare_coding', 'POST /api/bank/lines/:line/coding/proposal'],
    ['prepare_conversion', 'POST /api/bank/lines/:line/conversion/proposal'],
    ['profit_and_loss', 'GET /api/reports/profit-and-loss'],
    ['trial_balance', 'GET /api/reports/trial-balance'],
    ['year_marked_final', 'GET /api/reports/final-years'],
  ]);
});

test('only an assistant prepares a coding', async () => {
  const headers = { ...asSession('s'), 'content-type': 'application/json' };
  assert.deepEqual(codeOf(await send('POST', `/api/bank/lines/${bankLine.id}/coding/proposal`, headers, '{}')), [403, 'forbidden']);
});

test('the server does not start with a public route offered', async () => {
  const [{ offeredKey }, { WebModule }] = await Promise.all([built('web/offered.js'), built('web/web.module.js')]);
  const { handler } = routes().find(({ path }) => path === '/healthz')!;
  Reflect.defineMetadata(offeredKey, { tool: 'health' }, handler);
  try {
    assert.throws(() => WebModule.register(), /HealthController\.health is offered/);
  } finally {
    Reflect.deleteMetadata(offeredKey, handler);
  }
});

test('a route without a permission is refused', async () => {
  const { handler } = routes().find(({ path }) => path === '/healthz')!;
  Reflect.deleteMetadata(permissionKey, handler);
  const answer = await send('GET', '/healthz');
  Reflect.defineMetadata(permissionKey, 'public', handler);
  assert.deepEqual(codeOf(answer), [401, 'unauthorized']);
});

test('nothing older than TLS 1.3 is spoken, and slow requests are timed out', async () => {
  const refused = await new Promise<string>((resolve) => {
    const options = { host: '127.0.0.1', port: web.port, servername: 'localhost', ca: authority.cert };
    const socket = connect({ ...options, maxVersion: 'TLSv1.2' }, () => resolve('connected'));
    socket.on('error', (error: NodeJS.ErrnoException) => resolve(error.code ?? ''));
  });
  assert.match(refused, /PROTOCOL_VERSION/);
  const { requestTimeout, headersTimeout, maxConnections } = web.app.getHttpServer();
  assert.deepEqual([requestTimeout, headersTimeout, maxConnections], [365_000, 10_000, 1000]);
});

test('health follows the database and says nothing about it', { timeout: 5000 }, async () => {
  assert.equal((await send('GET', '/healthz')).status, 200);
  reachable = false;
  lines.length = 0;
  const answer = await send('GET', '/healthz');
  reachable = true;
  assert.deepEqual(codeOf(answer), [503, 'unavailable']);
  assert.doesNotMatch(answer.body, /password/);
  assert.equal((await lineWith(503)).cause, '28P01');
});

test('the page carries a fresh nonce that its policy allows', async () => {
  const nonces = [];
  for (const path of ['/', '/index.html', '/accounts?code=hidden']) {
    const answer = await send('GET', path);
    const nonce = /ngCspNonce="([^"]+)"/.exec(answer.body)?.[1] ?? '';
    assert.match(String(answer.headers['content-security-policy']), new RegExp(`'nonce-${nonce.replaceAll('+', '\\+')}'`));
    assert.match(String(answer.headers['content-security-policy']), /frame-src blob:/);
    assert.equal(answer.headers['cache-control'], 'no-store');
    assert.equal(answer.headers['x-powered-by'], undefined);
    nonces.push(nonce);
  }
  assert.equal(new Set(nonces).size, 3);
  assert.match(String((await send('GET', '/api/session')).headers['content-security-policy']), /^default-src 'none';(?!.*frame-src)/);
});

test('a hashed file is served for good, with the same headers', async () => {
  const answer = await send('GET', '/main-ABCDEF12.js');
  assert.equal(answer.body, 'run()');
  assert.equal(answer.headers['cache-control'], 'public, max-age=31536000, immutable');
  assert.equal(answer.headers['x-content-type-options'], 'nosniff');
});

test('a file packed at build time goes out packed to a browser that takes it, and an answer of the API never', async () => {
  const packed = await send('GET', '/main-ABCDEF12.js?v=1', { 'accept-encoding': 'gzip, br' });
  assert.equal(packed.body, 'packed');
  assert.equal(packed.headers['content-encoding'], 'br');
  assert.equal(packed.headers['content-type'], 'text/javascript; charset=utf-8');
  assert.equal(packed.headers['cache-control'], 'public, max-age=31536000, immutable');
  assert.equal(packed.headers.vary, 'Accept-Encoding');
  const zipped = await send('GET', '/main-ABCDEF12.js', { 'accept-encoding': 'gzip' });
  assert.deepEqual([zipped.body, zipped.headers['content-encoding']], ['zipped', 'gzip']);
  assert.equal(zipped.headers['content-type'], 'text/javascript; charset=utf-8');
  const plain = await send('GET', '/main-ABCDEF12.js', { 'accept-encoding': 'identity' });
  assert.deepEqual([plain.body, plain.headers['content-encoding'], plain.headers.vary], ['run()', undefined, 'Accept-Encoding']);
  const underApi = await send('GET', '/api/answer.js', { 'accept-encoding': 'br' });
  assert.equal(underApi.status, 404);
  assert.notEqual(underApi.body, 'packed');
  assert.equal(underApi.headers['content-encoding'], undefined);
});

test('no path leads out of the served directory', async () => {
  for (const path of ['/../key.pem', '/%2e%2e/key.pem', '/..%2fkey.pem']) {
    assert.doesNotMatch((await send('GET', path)).body, /PRIVATE KEY/, path);
  }
});

test('one address holds only so many connections, unless it is a trusted proxy', { timeout: 5000 }, async (context) => {
  const first = web;
  const sockets: Socket[] = [];
  context.after(async () => {
    sockets.forEach((socket) => socket.destroy());
    if (web !== first) await web.close();
    web = first;
  });
  const hold = async (localAddress?: string) => {
    const socket = dial({ port: web.port, host: '127.0.0.1', localAddress });
    sockets.push(socket);
    await once(socket, 'connect');
    return socket;
  };
  lines.length = 0;
  web = await start(database, {}, true, { connectionsPerAddress: 1 });
  await hold();
  await assert.rejects(send('GET', '/healthz'), /ECONNRESET|socket disconnected|socket hang up/);
  await assert.rejects(send('GET', '/healthz'), /ECONNRESET|socket disconnected|socket hang up/);
  const refusals = () => lines.map((line) => JSON.parse(line)).filter((line) => line.refused);
  assert.deepEqual(refusals(), [{ refused: 'connections', address: '127.0.0.1' }]);
  await hold('127.0.0.2');
  await once((await hold('127.0.0.2')).resume(), 'close');
  assert.deepEqual(refusals().map((line) => line.address), ['127.0.0.1', '127.0.0.2']);
  sockets.forEach((socket) => socket.destroy());
  await web.close();
  const proxies = proxySettings({ A_WEB_TRUSTED_PROXIES: '127.0.0.1', A_WEB_CLIENT_HEADER: 'x-real-ip' }, 'A');
  web = await start(database, {}, true, { connectionsPerAddress: 1, apiPerAddress: 1, proxies });
  await hold();
  const from = async (address: string) => (await send('GET', '/healthz', { 'x-real-ip': address })).status;
  assert.deepEqual([await from('203.0.113.7'), await from('203.0.113.7'), await from('203.0.113.8')], [200, 429, 200]);
});

test('refusals have the error shape and reach nothing', { timeout: 5000 }, async () => {
  const signedIn = { ...json, cookie: `__Host-session=${'o'.repeat(43)}` };
  const release = '/api/invoices/held/release';
  lines.length = 0;
  assert.deepEqual(codeOf(await send('GET', '/', { host: 'elsewhere.example' })), [421, 'wrong_host']);
  assert.deepEqual(codeOf(await send('POST', '/api/x', { 'content-type': 'application/json' })), [403, 'wrong_origin']);
  assert.deepEqual(codeOf(await send('POST', '/api/x', { origin: 'https://localhost' })), [415, 'unsupported_media_type']);
  assert.deepEqual(codeOf(await send('GET', '/api/nothing')), [404, 'not_found']);
  assert.deepEqual(codeOf(await send('POST', release, signedIn, '{')), [400, 'bad_request']);
  assert.deepEqual(codeOf(await send('POST', release, signedIn, `"${'a'.repeat(160)}"`)), [413, 'too_large']);
  const csv = { 'content-type': 'text/csv' };
  assert.deepEqual(codeOf(await send('POST', release, json, '{')), [401, 'unauthorized']);
  const upload = { ...signedIn, ...csv, cookie: `__Host-session=${'q'.repeat(43)}` };
  assert.deepEqual(codeOf(await send('POST', release, upload, 'a'.repeat(300_000))), [413, 'too_large']);
  const seen = '127.0.0.1';
  assert.deepEqual(await addressed(8), [
    ['wrong_host', seen],
    ['wrong_origin', seen],
    ['unsupported_media_type', seen],
    ['not_found', undefined],
    ['bad_request', undefined],
    ['too_large', seen],
    ['unauthorized', seen],
    ['too_large', seen],
  ]);
});

test('sign-ins started are limited, and callbacks by a wider limit of their own', { timeout: 5000 }, async () => {
  for (let asked = 0; asked < 4; asked++) assert.deepEqual(JSON.parse((await send('GET', '/api/signin/providers')).body), { providers: [] });
  lines.length = 0;
  for (let started = 0; started < 3; started++) assert.equal((await send('POST', '/api/signin', json, '{}')).status, 400);
  const answer = await send('POST', '/api/signin', json, '{}');
  assert.deepEqual(codeOf(answer), [429, 'too_many_requests']);
  assert.equal(answer.headers['retry-after'], '60');
  assert.deepEqual(await addressed(4), [
    ['bad_request', '127.0.0.1'],
    ['bad_request', '127.0.0.1'],
    ['bad_request', '127.0.0.1'],
    ['too_many_requests', '127.0.0.1'],
  ]);
  for (let returned = 0; returned < 18; returned++) {
    assert.equal((await send('GET', '/auth/callback')).headers.location, '/signin?error=signin_failed');
  }
  const over = await send('GET', '/auth/callback');
  assert.deepEqual([over.status, over.headers.location, over.headers['retry-after']], [303, '/signin?error=too_many_requests', '60']);
});

test('the log names the route and the code, never what was sent', { timeout: 5000 }, async () => {
  lines.length = 0;
  await send('GET', '/healthz?token=hidden', { cookie: 'a=hidden' });
  await send('POST', '/api/invoices/held/release', { ...json, cookie: `__Host-session=${'r'.repeat(43)}` }, '{"hidden');
  const health = await lineWith(200);
  const refused = await lineWith(400);
  assert.equal(health.route, '/healthz');
  assert.equal(refused.code, 'bad_request');
  assert.deepEqual([health.address, refused.address], [undefined, undefined]);
  assert.doesNotMatch(lines.join(), /hidden|127\.0\.0\.1/);
  await send('GET', '/api/session', { 'x-real-ip': '203.0.113.9' });
  const unknown = await lineWith(401);
  assert.equal(unknown.address, '127.0.0.1');
  assert.deepEqual(Object.keys(unknown).sort(), ['address', 'code', 'error', 'ms', 'requestId', 'route', 'status']);
  await send('GET', '/auth/callback?code=hidden');
  assert.equal((await lineWith(303)).address, '127.0.0.1');
  assert.doesNotMatch(lines.join(), /hidden/);
});

test('behind a trusted proxy the logged address is the visitor’s', { timeout: 5000 }, async (context) => {
  const first = web;
  context.after(async () => {
    await web.close();
    web = first;
  });
  const proxies = proxySettings({ A_WEB_TRUSTED_PROXIES: '127.0.0.1', A_WEB_CLIENT_HEADER: 'x-real-ip' }, 'A');
  web = await start(database, {}, true, { proxies });
  lines.length = 0;
  await send('GET', '/api/session', { 'x-real-ip': '2001:db8:1:2::7' });
  assert.equal((await lineWith(401)).address, '2001:db8:1:2::/64');
});

test('a request cut off before its answer is not logged as answered', { timeout: 5000 }, async () => {
  lines.length = 0;
  const headers = { host: 'localhost', ...json, 'content-length': '10', cookie: `__Host-session=${'s'.repeat(43)}` };
  const options = { host: '127.0.0.1', port: web.port, servername: 'localhost', ca: authority.cert, agent: false };
  const cut = request({ ...options, method: 'POST', path: '/api/invoices/held/release', headers });
  cut.on('error', () => {});
  cut.write('{', () => cut.destroy());
  assert.equal((await lineWith('aborted')).route, '/api/invoices/held/release');
});

test('the assistant endpoints are served only when switched on, without our origin and within their own limits', { timeout: 5000 }, async (context) => {
  const form = { 'content-type': 'application/x-www-form-urlencoded' };
  const metadata = '/.well-known/oauth-authorization-server';
  assert.deepEqual(codeOf(await send('GET', metadata)), [404, 'not_found']);
  assert.deepEqual(codeOf(await send('POST', '/oauth/token', form)), [403, 'wrong_origin']);
  const usual = web;
  const proxies = proxySettings({ A_WEB_TRUSTED_PROXIES: '127.0.0.1', A_WEB_CLIENT_HEADER: 'x-real-ip' }, 'A');
  const on = await start(database, undefined, true, { assistants: { clientHosts: ['assistant.example'] }, apiPerAddress: 3, proxies });
  web = on;
  context.after(async () => {
    web = usual;
    await on.close();
  });
  const refusal = (answer: { status: number; body: string }) => [answer.status, JSON.parse(answer.body).error];
  const busy = [429, 'temporarily_unavailable'];
  const found = JSON.parse((await send('GET', metadata)).body);
  assert.equal(found.token_endpoint, 'https://localhost/oauth/token');
  assert.equal((await send('GET', '/oauth/jwks', { 'x-real-ip': '10.0.1.1' })).status, 200);
  assert.deepEqual(codeOf(await send('GET', '/.well-known/openid-configuration')), [404, 'not_found']);
  assert.deepEqual(refusal(await send('GET', metadata, { host: 'other.example' })), [421, 'invalid_request']);
  const token = await send('POST', '/oauth/token', form, 'grant_type=authorization_code');
  assert.deepEqual(refusal(token), [400, 'invalid_request']);
  assert.equal(token.headers['x-content-type-options'], 'nosniff');
  assert.deepEqual(codeOf(await send('POST', '/oauth/token/', form)), [403, 'wrong_origin']);
  assert.equal((await send('POST', '/oauth/revoke', form)).status, 400);
  const over = await send('POST', '/oauth/token', form);
  assert.deepEqual(refusal(over), busy);
  assert.equal(over.headers['retry-after'], '60');
  for (let start = 0; start < 3; start++) assert.equal((await send('GET', '/oauth/authorize')).status, 400);
  assert.deepEqual(refusal(await send('GET', '/oauth/authorize/abc')), busy);
  const from = (last: number) => send('GET', metadata, { 'x-real-ip': `10.0.0.${last}` });
  for (let other = 1; other <= 26; other++) assert.equal((await from(other)).status, 200);
  assert.deepEqual(refusal(await from(27)), busy);
});

test('an assistant calls the offered tools with its token, and nothing else takes it', async (context) => {
  const usual = web;
  const bearer = { authorization: `Bearer ${presented}` };
  const posted = { ...bearer, 'content-type': 'application/json' };
  assert.deepEqual(codeOf(await send('POST', '/api/mcp', posted, '{}')), [403, 'wrong_origin']);
  const on = await start(database, undefined, true, { assistants: { clientHosts: ['assistant.example'] }, apiPerAddress: 50 });
  web = on;
  const held: ReturnType<typeof request>[] = [];
  context.after(async () => {
    held.forEach((open) => open.destroy());
    web = usual;
    await on.close();
  });
  const asked = async (method: string, params?: object, headers: Record<string, string> = posted) => {
    const answer = await send('POST', '/api/mcp', headers, JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }));
    return { ...answer, ...(JSON.parse(answer.body) as { result?: any; error?: any }) };
  };

  const described = await send('GET', '/.well-known/oauth-protected-resource/api/mcp');
  assert.equal(described.body, (await send('GET', '/.well-known/oauth-protected-resource')).body);
  assert.match(String(described.headers['content-security-policy']), /^default-src 'none';(?!.*frame-src)/);
  assert.equal(JSON.parse(described.body).resource, 'https://localhost/api/mcp');
  for (const headers of [{ 'content-type': 'application/json' }, { ...posted, authorization: 'Bearer other' }, { ...asSession('s'), 'content-type': 'application/json' }]) {
    const refused = await asked('tools/list', undefined, headers);
    assert.match(String(refused.headers['content-security-policy']), /^default-src 'none';(?!.*frame-src)/);
    assert.deepEqual([refused.status, refused.error.code], [401, 'unauthorized']);
    assert.match(String(refused.headers['www-authenticate']), /^Bearer resource_metadata="https:\/\/localhost\/\.well-known\/oauth-protected-resource\/api\/mcp", scope="books\.reports books\.bank books\.prepare"$/);
  }
  assert.equal((await send('GET', '/api/mcp', bearer)).status, 405);
  assert.equal((await asked('tools/list', undefined, { ...posted, origin: 'https://other.example' })).status, 403);
  assert.equal((await send('GET', '/api/accounts', bearer)).status, 401);

  const listed = (await asked('tools/list')).result.tools as { name: string; inputSchema: { required: string[] } }[];
  assert.deepEqual(listed.map(({ name }) => name).sort(), ['account_lines', 'balance_sheet', 'list_accounts', 'list_bank_accounts', 'list_bank_lines', 'list_refused_bookings', 'profit_and_loss', 'trial_balance', 'year_marked_final']);
  const given: Record<string, string> = { id: bankAccount.id, code: '100', date: '2026-04-02', from: '2026-04-01', to: '2026-04-02' };
  for (const { name, inputSchema } of listed) {
    const args = Object.fromEntries(inputSchema.required.map((property) => [property, given[property]!]));
    const { result } = await asked('tools/call', { name, arguments: args });
    const wanted = name.startsWith('list_') || name === 'year_marked_final' ? undefined : 'reports_not_set_up';
    assert.equal(result.structuredContent ? undefined : JSON.parse(result.content[0].text).code, wanted, name);
  }
  const final = await asked('tools/call', { name: 'year_marked_final', arguments: {} });
  assert.deepEqual(final.result.structuredContent, { markedFinalThrough: '2025-03-31' });
  const logged = lines.map((line) => JSON.parse(line)).find((line) => line.tool === 'list_bank_lines');
  assert.deepEqual([logged.route, logged.tenant, logged.user, logged.connection.length], ['/api/mcp', tenant, user, 64]);
  assert.ok(!lines.join().includes(presented));
  const narrow = { ...posted, authorization: `Bearer ${reportsOnly}` };
  assert.deepEqual(
    ((await asked('tools/list', undefined, narrow)).result.tools as { name: string }[]).map(({ name }) => name).sort(),
    ['account_lines', 'balance_sheet', 'list_accounts', 'list_refused_bookings', 'profit_and_loss', 'trial_balance', 'year_marked_final'],
  );
  const bank = await asked('tools/call', { name: 'list_bank_accounts', arguments: {} }, narrow);
  assert.equal(JSON.parse(bank.result.content[0].text).code, 'forbidden');

  assert.equal((await send('POST', '/api/mcp', posted, 'x'.repeat(40_000))).status, 413);
  assert.equal((await send('POST', '/api/mcp', posted, '{')).status, 400);
  assert.equal((await send('POST', '/api/mcp', posted, 'null')).status, 400);
  disabled = true;
  assert.equal((await asked('tools/list')).status, 401);
  disabled = false;
  assert.equal((await send('POST', '/api/mcp', bearer, '{}')).status, 415);

  const stranger = { ...posted, authorization: 'Bearer other' };
  let strange = await asked('tools/list', undefined, stranger);
  for (let tries = 0; strange.status === 401 && tries < 100; tries += 1) strange = await asked('tools/list', undefined, stranger);
  assert.deepEqual([strange.status, (await asked('tools/list')).status], [429, 200]);

  const options = { host: '127.0.0.1', port: web.port, servername: 'localhost', ca: authority.cert, agent: false, method: 'POST', path: '/api/mcp' };
  for (const open of [1, 2].map(() => request({ ...options, headers: { host: 'localhost', ...posted, 'content-length': '2' } }))) {
    held.push(open);
    open.on('error', () => {});
    open.flushHeaders();
  }
  let third = await asked('tools/list');
  for (let tries = 1; third.status === 200 && tries < 20; tries += 1) {
    await setImmediate();
    third = await asked('tools/list');
  }
  assert.deepEqual([third.status, third.headers['retry-after']], [429, '1']);
});

const asSession = (letter: string) => ({ origin: 'https://localhost', cookie: `__Host-session=${letter.padEnd(43, '_')}` });
const pdfTo = (letter: string, length: number) => ({ ...asSession(letter), 'content-type': 'application/pdf', 'content-length': String(length) });
const lineFiles = () => `/api/bank/lines/${bankLine.id}/files`;

function unsent(method: string, path: string, headers: Record<string, string>): Promise<number | 'closed'> {
  return new Promise((resolve) => {
    const options = { host: '127.0.0.1', port: web.port, servername: 'localhost', ca: authority.cert, agent: false };
    const sent = request({ ...options, method, path, headers: { host: 'localhost', ...headers } }, (response) => {
      resolve(response.statusCode ?? 0);
      sent.destroy();
    });
    sent.on('error', () => resolve('closed'));
    sent.flushHeaders();
  });
}

test('a list of documents is narrowed only by what it knows', async () => {
  const listed = async (query: string) => (await send('GET', `/api/sales/invoices?${query}`, asSession(`list-${query.length}`))).status;
  for (const query of ['show=all&search=acme', `search=${'y'.repeat(100)}`]) assert.equal(await listed(query), 200);
  for (const query of ['show=due', 'show=all&show=paid', `search=${'x'.repeat(101)}`, 'search=%00']) assert.equal(await listed(query), 400);
});

test('the files of an invoice are sought among invoices, those of a bill among bills', async () => {
  for (const [path, kind] of [['sales/invoices', 'invoice'], ['purchases/bills', 'bill']] as const) {
    assert.equal((await send('GET', `/api/${path}/${attached.id}/files`, asSession(`files-of-${kind}`))).status, 200);
    assert.deepEqual(asked.at(-1), [kind]);
  }
});

test('a file goes onto a bank line with its cleaned name, and is downloaded as a download', async () => {
  const given = Buffer.from('%PDF-1.7');
  const added = await send('POST', lineFiles(), { ...pdfTo('file-add', given.length), 'file-name': encodeURIComponent('receipt €.pdf') }, given);
  assert.equal(added.status, 200);
  assert.deepEqual([inserted[5], inserted[6]], ['receipt €.pdf', given]);
  for (const turn of ['file-again', 'file-once-more'])
    assert.equal((await send('POST', lineFiles(), pdfTo(turn, given.length), given)).status, 200);
  const elsewhere = `/api/bank/lines/${attached.id}/files`;
  assert.equal((await send('GET', elsewhere, asSession('file-elsewhere'))).status, 404);
  assert.equal((await send('POST', elsewhere, pdfTo('file-elsewhere', given.length), given)).status, 404);
  assert.deepEqual(JSON.parse(added.body).storage, { usedBytes: 900, quotaBytes: 2048 * 1024 * 1024, nearlyFull: false });
  assert.deepEqual(JSON.parse((await send('GET', lineFiles(), asSession('file-list'))).body).files, [attached]);

  const file = await send('GET', `/api/files/${attached.id}`, asSession('file-get'));
  assert.equal(file.body, '%PDF-1.7');
  const { headers } = file;
  assert.deepEqual(
    [headers['content-type'], headers['content-length'], headers['content-disposition'], headers['content-security-policy'], headers['x-content-type-options']],
    ['application/pdf', '8', "attachment; filename*=UTF-8''a%20%27b%27.pdf", "default-src 'none'; frame-ancestors 'none'; sandbox", 'nosniff'],
  );
});

test('a draft invoice is refused for a body or a cursor of another shape', async () => {
  const post = async (letter: string, path: string, body: object) =>
    (await send('POST', path, { ...asSession(letter), ...json }, JSON.stringify(body))).status;
  assert.equal(await post('sale-field', '/api/sales/drafts', { id: randomUUID(), customer: 7 }), 400);
  assert.equal(await post('sale-id', '/api/sales/drafts', { id: 'one' }), 400);
  assert.equal(await post('sale-revision', `/api/sales/drafts/${randomUUID()}`, { revision: '1' }), 400);
  assert.equal((await send('GET', '/api/sales/drafts?after=1', asSession('sale-after'))).status, 400);
  assert.equal(await post('sale-settings', '/api/sales/invoice-settings', { prefix: 7 }), 400);
  const approval = `/api/sales/drafts/${randomUUID()}/approve`;
  assert.equal(await post('sale-approve-text', approval, { revision: '1' }), 400);
  assert.equal(await post('sale-approve-day', approval, { revision: 1, bookOn: 'soon' }), 400);
  for (const [index, buyer] of ['a@b.example', [], { email: 7 }, { addressLines: 'Quay' }, { addressLines: [7] }].entries()) {
    assert.equal(await post(`sale-approve-buyer-${index}`, approval, { revision: 1, buyer }), 400);
  }
  assert.equal(await post('sale-approve-none', approval, { revision: 1 }), 404);
  assert.equal(await post('sale-plan-none', `${approval}/plan`, { revision: 1 }), 404);
});

test('a draft bill holds only fields that were checked, whatever the body also carries', async () => {
  const post = (letter: string, body: object) =>
    send('POST', '/api/purchases/drafts', { ...asSession(letter), ...json }, JSON.stringify(body));
  const bad = { id: randomUUID(), fields: { supplier: 7 } };
  await post('draft-extra', bad);
  assert.equal(inserted.includes(7), false);
  assert.equal(inserted[2], null);
  assert.equal((await post('draft-typed', { id: randomUUID(), supplier: 7 })).status, 400);
  assert.equal((await post('draft-id', { id: 'one' })).status, 400);
  assert.equal((await send('GET', '/api/purchases/drafts?after=1', asSession('draft-after'))).status, 400);
  const approve = async (letter: string, body: object) =>
    (await send('POST', `/api/purchases/drafts/${randomUUID()}/approve`, { ...asSession(letter), ...json }, JSON.stringify(body))).status;
  assert.equal(await approve('approve-text', { revision: '1' }), 400);
  assert.equal(await approve('approve-supply', { revision: 1, supplyInfo: 'yes' }), 400);
  for (const [index, anyway] of [' ', 'two\nlines', 1].entries()) {
    assert.equal(await approve(`approve-note-${index}`, { revision: 1, anyway }), 400);
  }
  assert.equal(await approve('approve-day', { revision: 1, bookOn: 'soon' }), 400);
  assert.equal(await approve('approve-unknown', { revision: 1 }), 404);
  const undo = async (letter: string, body: object) =>
    (await send('POST', `/api/purchases/bills/${randomUUID()}/void`, { ...asSession(letter), ...json }, JSON.stringify(body))).status;
  for (const [index, reason] of [undefined, ' ', 'two\nlines', 1].entries()) {
    assert.equal(await undo(`void-reason-${index}`, { reason }), 400);
  }
  assert.equal(await undo('void-day', { reason: 'entered twice', bookOn: '2027-02-30' }), 400);
  assert.equal(await undo('void-unknown', { reason: 'entered twice' }), 404);
  const writeOff = async (letter: string, body: object) =>
    (await send('POST', `/api/purchases/bills/${randomUUID()}/write-off`, { ...asSession(letter), ...json }, JSON.stringify(body))).status;
  assert.equal(await writeOff('off-bad', { id: randomUUID(), due: randomUUID() }), 400);
  assert.equal(await writeOff('off-unknown', { id: randomUUID(), due: randomUUID(), reason: 'gone' }), 404);
  const undoOff = `/api/purchases/bills/${randomUUID()}/write-off/${randomUUID()}/undo`;
  assert.equal((await send('POST', undoOff, { ...asSession('off-undo'), ...json }, '{}')).status, 404);
  const pay = async (letter: string, body: object, query = '') =>
    (await send('POST', `/api/purchases/bills/${randomUUID()}/paid-other${query}`, { ...asSession(letter), ...json }, JSON.stringify(body))).status;
  const payment = { id: randomUUID(), date: '2027-04-02', account: '900', amount: '4600' };
  assert.equal(await pay('pay-bad', { ...payment, amount: '46.00' }), 400);
  assert.equal(await pay('pay-day', payment, '?bookOn=soon'), 400);
  assert.equal(await pay('pay-flag', payment, '?dryRun=yes'), 400);
  const preview = await send('POST', `/api/sales/invoices/${randomUUID()}/refunds?dryRun=yes`, { ...asSession('refund-flag'), ...json }, JSON.stringify(payment));
  assert.deepEqual(codeOf(preview), [400, 'bad_request']);
  const planned = (await send('POST', `/api/purchases/drafts/${randomUUID()}/approve/plan`, { ...asSession('plan-unknown'), ...json }, '{"revision":1}')).status;
  assert.equal(planned, 404);
  const unread = await send('POST', `/api/purchases/drafts/${randomUUID()}/approve/plan`, { ...asSession('plan-unread'), ...json }, '{}');
  assert.equal(unread.status, 400);
});

test('a credit note whose body is not read is refused', async () => {
  const path = `/api/sales/invoices/${randomUUID()}/credits`;
  const answer = await send('POST', path, { ...asSession('credit-bad'), ...json }, '{"number":"CN-1"}');
  assert.deepEqual(codeOf(answer), [400, 'bad_request']);
  const note = { id: randomUUID(), number: '1', date: '2026-07-10', reason: 'r', lines: [{ line: 1, gross: '1' }] };
  const unknown = await send('POST', path, { ...asSession('credit-unknown'), ...json }, JSON.stringify(note));
  assert.deepEqual(codeOf(unknown), [404, 'not_found']);
  const plan = await send('POST', `${path}/plan`, { ...asSession('credit-plan'), ...json }, '{"date":"2026-07-10"}');
  assert.deepEqual(codeOf(plan), [400, 'bad_request']);
  const asked = JSON.stringify({ date: note.date, lines: note.lines });
  const absent = await send('POST', `${path}/plan`, { ...asSession('credit-plan-unknown'), ...json }, asked);
  assert.deepEqual(codeOf(absent), [404, 'not_found']);
});

test('a credit note on a bill that is not read or not there is refused, and is looked for among the bills', async () => {
  const path = `/api/purchases/bills/${randomUUID()}/credits`;
  const note = { id: randomUUID(), number: '1', date: '2026-07-10', reason: 'r', lines: [{ line: 1, gross: '1' }] };
  const asked = async (to: string, user: string, body: string) => codeOf(await send('POST', to, { ...asSession(user), ...json }, body));
  const kinds: unknown[] = [];
  const watched = {
    query: async (text: string, values?: unknown[]) => {
      if (text.includes('AS "openingDay"')) kinds.push(values![2]);
      return client.query(text, values);
    },
  };
  const first = web;
  web = await start({ ...database, withTenant: async (_tenant: string, work: (given: typeof watched) => unknown) => work(watched) });
  try {
    assert.deepEqual(await asked(path, 'bill-credit-bad', '{"number":"CN-1"}'), [400, 'bad_request']);
    assert.deepEqual(await asked(path, 'bill-credit-unknown', JSON.stringify(note)), [404, 'not_found']);
    assert.deepEqual(await asked(`${path}/plan`, 'bill-credit-plan', '{"date":"2026-07-10"}'), [400, 'bad_request']);
    const wanted = JSON.stringify({ date: note.date, lines: note.lines });
    assert.deepEqual(await asked(`${path}/plan`, 'bill-credit-plan-unknown', wanted), [404, 'not_found']);
    assert.deepEqual(kinds, ['bill', 'bill']);
  } finally {
    await web.close();
    web = first;
  }
});

test('only a file that is on the line is taken off it', async () => {
  const remove = (file: string) => send('POST', `${lineFiles()}/${file}/remove`, { ...asSession('file-remove'), ...json }, '{}');
  const before = recorded.length;
  assert.equal((await remove('c0000000-0000-4000-8000-000000000009')).status, 404);
  assert.equal(recorded.length, before);
  assert.equal((await remove(attached.id)).status, 200);
  assert.equal(recorded.length, before + 1);
});

test('a file is refused before its bytes are read', { timeout: 5000 }, async () => {
  const path = lineFiles();
  const pdf = { 'content-type': 'application/pdf', 'content-length': '100', origin: 'https://localhost' };
  assert.equal(await unsent('POST', path, pdf), 401);
  assert.equal(await unsent('POST', path, { ...pdfTo('file-origin', 100), origin: 'https://other.example' }), 403);
  assert.equal(await unsent('POST', path, { ...pdfTo('file-type', 100), 'content-type': 'text/csv' }), 415);
  assert.equal(await unsent('POST', path, pdfTo('file-large', 20 * 1024 * 1024 + 1)), 413);
  assert.equal(await unsent('POST', path, pdfTo('file-empty', 0)), 400);
  assert.equal(await unsent('POST', path, { ...pdfTo('file-packed', 100), 'content-encoding': 'gzip' }), 415);
  assert.equal(await unsent('POST', '/api/invoices/held/release', pdfTo('file-elsewise', 100)), 415);
  const full = await start(database, {}, true, { fileQuotaBytes: 999 });
  const before = web;
  web = full;
  try {
    for (const turn of ['file-quota', 'file-quota-2', 'file-quota-3']) assert.equal(await unsent('POST', path, pdfTo(turn, 100)), 400);
  } finally {
    web = before;
    await full.close();
  }
});

test('only an upload may take longer than other requests', { timeout: 10_000 }, async () => {
  const quick = await start(database, {}, true, { requestSeconds: 1 });
  const before = web;
  web = quick;
  try {
    const stalled = unsent('POST', '/api/invoices/held/release', { ...asSession('file-stalled'), ...json, 'content-length': '10' });
    let slow: number | 'closed' | 'open' = 'open';
    const upload = unsent('POST', lineFiles(), pdfTo('file-slow', 100));
    void upload.then((answer) => (slow = answer));
    assert.equal(await stalled, 'closed');
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(slow, 'open');
  } finally {
    web = before;
    await quick.close();
  }
});

test('a role that the chart does not give is refused by its name', async () => {
  const own = { ...json, cookie: `__Host-session=${'R'.repeat(43)}` };
  for (const body of ['{"role":"gateway_clearing","code":"610"}', '{"code":"610"}']) {
    const answer = await send('POST', '/api/accounts/roles', own, body);
    assert.deepEqual(codeOf(answer), [400, 'refused'], body);
    assert.equal(JSON.parse(answer.body).error.details[0].code, 'role', body);
  }
});

test('a gateway is chosen with its code, currency and account, each as text', async () => {
  const own = { ...json, cookie: `__Host-session=${'G'.repeat(43)}` };
  for (const body of ['{"gateway":"card","currency":"NZD"}', '{"gateway":1,"currency":"NZD","code":"620"}']) {
    assert.deepEqual(codeOf(await send('POST', '/api/gateways', own, body)), [400, 'bad_request'], body);
  }
});

test('a move of unpaid GST names the difference in minor units', async () => {
  const own = { ...json, cookie: `__Host-session=${'y'.repeat(43)}` };
  const first = web;
  try {
    web = await start(database, undefined, undefined, { apiPerSession: 4 });
    for (const [route, body] of [['gst', '{"difference":"1500"}'], ['gst', '{"difference":"15.00","from":"tax"}'], ['gst', '{"difference":"1500","from":"820"}'], ['gst/undo', '{}']]) {
      assert.deepEqual(codeOf(await send('POST', `/api/opening/${route}`, own, body)), [400, 'bad_request'], body);
    }
  } finally {
    await web.close();
    web = first;
  }
  const none = async (text: string) => (/sessions|FROM users/.test(text) ? client.query(text) : { rows: [{ carried: '0', held: '0' }].filter(() => text.includes('items.carried')), rowCount: 0 });
  try {
    web = await start({ ...database, withTenant: async (_: string, work: (client: object) => unknown) => work({ query: none }) }, undefined, undefined, { apiPerSession: 3 });
    for (const [route, body, code] of [['gst', '{"difference":"1500","from":"tax"}', 'settled'], ['gst', '{"difference":"1500","from":"opening_balances"}', 'settled'], ['gst/undo', '{"key":"acc:opening-added/1"}', 'no_posting']]) {
      assert.equal(JSON.parse((await send('POST', `/api/opening/${route}`, own, body)).body).error.details[0].code, code, body);
    }
  } finally {
    await web.close();
    web = first;
  }
});

test('an owner chooses the account for a role', async () => {
  const own = { ...json, cookie: `__Host-session=${'S'.repeat(43)}` };
  const written: unknown[][] = [];
  const chart = {
    query: async (text: string, values?: unknown[]) => {
      if (/sessions|FROM users/.test(text)) return client.query(text);
      if (text.startsWith('UPDATE accounts')) written.push(values!.slice(1));
      const held = { id: 'a', code: '200', type: 'income', role: null, bank: false, used: false, payroll: false };
      return { rows: text.includes('AS payroll') ? [held] : text.includes('posting_lines') ? [{ code: '200' }] : [], rowCount: 1 };
    },
  };
  const first = web;
  web = await start({ ...database, withTenant: async (_: string, work: (client: object) => unknown) => work(chart) });
  try {
    const answer = await send('POST', '/api/accounts/roles', own, '{"role":"sales","code":"200"}');
    assert.deepEqual([answer.status, JSON.parse(answer.body)], [200, { changed: true }]);
    assert.deepEqual(written, [['a', 'sales']]);
    const read = await send('GET', '/api/accounts/roles', own);
    assert.deepEqual([read.status, JSON.parse(read.body).used], [200, ['200']]);
  } finally {
    await web.close();
    web = first;
  }
});
