import assert from 'node:assert/strict';
import { test } from 'node:test';
import type * as grpc from '@grpc/grpc-js';
import { enforcedBy, servedMethods, type MethodTable, type Service } from './method-table.ts';

const method = (path: string, more: object = {}) =>
  ({ path, requestStream: false, responseStream: false, ...more }) as grpc.MethodDefinition<unknown, unknown>;
const handler = async () => ({});
const service: Service = { definition: { Read: method('/a.S/Read') }, handlers: { Read: handler } };
const table: MethodTable = { '/a.S/Read': { scopes: ['read'] } };

test('a served method comes with its path and handler', () => {
  assert.deepEqual(
    servedMethods([service], table).map(({ path, name }) => [path, name]),
    [['/a.S/Read', 'Read']],
  );
});

const failures: [string, RegExp, Service, MethodTable][] = [
  ['a served method with no entry', /no scope/, service, {}],
  ['an entry with no scope', /no scope/, service, { '/a.S/Read': { scopes: [] } }],
  ['an entry with no method', /not served/, service, { ...table, '/a.S/Write': { scopes: ['write'] } }],
  ['a method with no handler', /no handler/, { definition: service.definition, handlers: {} }, table],
  [
    'a handler with no method',
    /does not define/,
    { definition: service.definition, handlers: { Read: handler, Write: handler } },
    table,
  ],
  [
    'a client stream',
    /streaming/,
    { definition: { Read: method('/a.S/Read', { requestStream: true }) }, handlers: { Read: handler } },
    table,
  ],
  [
    'a server stream',
    /streaming/,
    { definition: { Read: method('/a.S/Read', { responseStream: true }) }, handlers: { Read: handler } },
    table,
  ],
];

for (const [name, expected, served, entries] of failures) {
  test(`the start fails on ${name}`, () => assert.throws(() => servedMethods([served], entries), expected));
}

test('each dimension lists the methods that enforce it', () => {
  assert.deepEqual(
    enforcedBy({
      '/a.S/Read': { scopes: ['read'], dimensions: ['account'] },
      '/a.S/List': { scopes: ['read'], dimensions: ['account', 'branch'] },
      '/a.S/Other': { scopes: ['read'] },
    }),
    { account: ['/a.S/Read', '/a.S/List'], branch: ['/a.S/List'] },
  );
});
