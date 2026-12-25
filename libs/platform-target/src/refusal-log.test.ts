import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRefusalLog } from './refusal-log.ts';
import { refusal } from './refusal.ts';

test('each reason is logged at most once a second, with what was left out, and all are counted', () => {
  let now = 0;
  const lines: unknown[] = [];
  const log = createRefusalLog(
    () => now,
    (_, { reason, omitted }) => lines.push([reason, omitted]),
  );
  const record = (reason: 'EXPIRED' | 'MALFORMED') => log.record('/a.S/Read', refusal(reason));
  record('EXPIRED');
  record('EXPIRED');
  record('MALFORMED');
  now = 999;
  record('EXPIRED');
  now = 1000;
  record('EXPIRED');
  now = 2000;
  record('EXPIRED');
  assert.deepEqual(lines, [
    ['EXPIRED', 0],
    ['MALFORMED', 0],
    ['EXPIRED', 2],
    ['EXPIRED', 0],
  ]);
  assert.deepEqual(log.counts(), { EXPIRED: 5, MALFORMED: 1 });
});

test('a line holds the claims as text and no other field', () => {
  const lines: unknown[] = [];
  const log = createRefusalLog(
    () => 0,
    (event, fields) => lines.push([event, fields]),
  );
  log.record('/a.S/Read', refusal('EXPIRED', { sub: 'caller', jti: 'once', iat: 1n, exp: 2n }));
  const fields = { reason: 'EXPIRED', method: '/a.S/Read', sub: 'caller', jti: 'once', iat: '1', exp: '2' };
  assert.deepEqual(lines, [['call refused', { ...fields, dimensions: undefined, omitted: 0 }]]);
});

test('refused connections are counted and logged under the same limit, each cause on its own', () => {
  let now = 0;
  const lines: unknown[] = [];
  const log = createRefusalLog(
    () => now,
    (event, fields) => lines.push([event, fields]),
  );
  log.recordConnection('CERT_HAS_EXPIRED');
  log.recordConnection('CERT_HAS_EXPIRED');
  log.recordConnection('it is a certificate authority');
  now = 1000;
  log.recordConnection('CERT_HAS_EXPIRED');
  assert.deepEqual(lines, [
    ['connection refused', { why: 'CERT_HAS_EXPIRED', omitted: 0 }],
    ['connection refused', { why: 'it is a certificate authority', omitted: 0 }],
    ['connection refused', { why: 'CERT_HAS_EXPIRED', omitted: 1 }],
  ]);
  assert.deepEqual(log.connectionCounts(), { CERT_HAS_EXPIRED: 3, 'it is a certificate authority': 1 });
  assert.deepEqual(log.counts(), {});
});
