import assert from 'node:assert/strict';
import { once } from 'node:events';
import { connect } from 'node:net';
import { test } from 'node:test';
import { status } from '@grpc/grpc-js';
import { servedMethods } from '../../../../libs/platform-target/src/method-table.ts';
import { certificate } from '../../../../libs/platform/src/test-certificates.ts';
import type { Database } from '../database/database.ts';
import { startFeedListener } from '../listen.ts';
import { readPull } from './feed.ts';
import { bankListener, bankMethods, bankService } from './service.ts';

const tenant = '6f1c9e2a-3b4d-4c5e-8f90-123456789abc';
const request = {
  bank_account_id: 'no such id',
  from_date: '2026-07-01',
  to_date: '2026-07-09',
  pulled_at: '2026-07-10T00:00:00Z',
  lines: [{ id: 'a', date: '2026-07-02', amount: { amount: '-500', currency: 'NZD' }, description: 'Payee' }],
};

function called(change: object) {
  const logged: unknown[] = [];
  const service = bankService({} as Database, (event, fields) => logged.push([event, fields]), () => new Date('2026-07-10'));
  const [method] = servedMethods([service], bankMethods);
  const answer = method.handler({ ...request, ...change }, { tenant, sub: 'feed' } as never, () => {});
  return { answer, logged };
}

test('the call is served under its scope', () => {
  const [method, ...others] = servedMethods([bankService({} as Database, () => {})], bankMethods);
  assert.equal(method.path, '/magntre.bank.v1.BankService/ImportLines');
  assert.deepEqual(bankMethods[method.path], { scopes: ['accounting.bank_lines'] });
  assert.deepEqual(others, []);
});

test('a request on the wire is the request that is read', () => {
  const [{ definition }] = [bankService({} as Database, () => {})];
  const { requestSerialize, requestDeserialize } = (definition as any).ImportLines;
  const read = readPull(requestDeserialize(requestSerialize(request)), new Date('2026-07-10'));
  assert.ok(!('refusal' in read));
  assert.deepEqual([read.account, read.lines.length], [request.bank_account_id, 1]);
});

test('a refusal carries its status, reason, line and field, and is logged with no value', async () => {
  const { answer, logged } = called({ lines: [{ ...request.lines[0], date: 'Payee' }] });
  await assert.rejects(answer, (error: any) => {
    assert.equal(error.code, status.INVALID_ARGUMENT);
    assert.equal(error.message, 'line 0: date');
    assert.deepEqual(error.trailers.getMap(), { 'magntre-refusal': 'BAD_LINE', 'magntre-line': '0', 'magntre-field': 'date' });
    return true;
  });
  assert.deepEqual(logged, [['bank lines refused', { tenant, sub: 'feed', reason: 'BAD_LINE' }]]);
});

test('a refused balance names its field and no line', async () => {
  const { answer } = called({ balance: { amount: { amount: '1', currency: 'NZD' }, as_of: 'today' } });
  await assert.rejects(answer, (error: any) => {
    assert.deepEqual(error.trailers.getMap(), { 'magntre-refusal': 'BAD_BALANCE', 'magntre-field': 'as_of' });
    return true;
  });
});

test('an account that cannot exist is not found, without a line', async () => {
  const { answer } = called({});
  await assert.rejects(answer, (error: any) => {
    assert.equal(error.code, status.NOT_FOUND);
    assert.deepEqual(error.trailers.getMap(), { 'magntre-refusal': 'UNKNOWN_ACCOUNT' });
    return true;
  });
});

test('the listener starts with the feed limits and stops', async (t) => {
  const serverCa = certificate('server authority', 'ml-dsa-87');
  const callerCa = certificate('caller authority', 'ml-dsa-87');
  const identity = certificate('server', 'ml-dsa-87', serverCa, false, ['server']);
  const listener = await startFeedListener(
    {
      host: '127.0.0.1',
      port: 0,
      identity,
      callerCa: callerCa.cert,
      core: { address: '127.0.0.1:1', ca: serverCa.cert, secret: () => 'secret' },
      issuer: 'core',
    },
    4,
    {} as Database,
    () => {},
  );
  const sockets = Array.from({ length: 17 }, () => connect(listener.port, '127.0.0.1').on('error', () => {}));
  t.after(async () => {
    sockets.forEach((socket) => socket.destroy());
    await listener.stop();
  });
  await Promise.race(sockets.map((socket) => once(socket, 'close', { signal: AbortSignal.timeout(5000) })));
  assert.equal(listener.refusedConnections().TOO_MANY_CONNECTIONS, 1);
  assert.equal(bankListener.requestBytes, 4_194_304);
});
