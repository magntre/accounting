import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PassThrough } from 'node:stream';
import type { Database } from '../database/database.ts';
import type { Response } from './response.ts';
import type { SignedInRequest } from './session.controller.ts';
import { places, Uploads } from './uploads.ts';

test('a few uploads run at once, fewer for one tenant, and a finished one frees its place', () => {
  const take = places(3, 2);
  const first = take('a')!;
  assert.ok(take('a'));
  assert.equal(take('a'), undefined);
  assert.ok(take('b'));
  assert.equal(take('c'), undefined);
  first();
  assert.ok(take('c'));
});

test('the last place goes only to a tenant with no upload running', () => {
  const take = places(4, 2);
  take('a');
  take('a');
  take('b');
  assert.equal(take('b'), undefined);
  assert.ok(take('c'));
});

test('a file of entries of the wrong type, of no stated length or over the limit is refused unread', async () => {
  const uploads = new Uploads({} as Database, 0, 10);
  const refusal = (headers: object) =>
    uploads.receiveEntries({ headers } as SignedInRequest, {} as Response, 'a').then(() => 'taken', ({ code }) => code);
  const csv = { 'content-type': 'text/csv', 'content-length': '10' };
  assert.equal(await refusal({ ...csv, 'content-type': 'text/plain' }), 'unsupported_media_type');
  assert.equal(await refusal({ ...csv, 'content-encoding': 'gzip' }), 'unsupported_media_type');
  assert.equal(await refusal({ 'content-type': 'text/csv' }), 'bad_request');
  assert.equal(await refusal({ ...csv, 'content-length': '11' }), 'too_large');
});

test('a file of entries that stops short gives its place back', async () => {
  const uploads = new Uploads({} as Database, 0, 10);
  const short = async () => {
    const request = Object.assign(new PassThrough(), { headers: { 'content-type': 'text/csv', 'content-length': '10' } });
    const taken = uploads.receiveEntries(request as unknown as SignedInRequest, { once: () => {} } as unknown as Response, 'a');
    request.end('short');
    return taken.then(() => 'taken', ({ code, status }) => code ?? status);
  };
  assert.equal(await short(), 400);
  assert.equal(await short(), 400);
});
