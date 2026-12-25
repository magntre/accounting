import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { bodyReader } from './bodies.ts';

const read = bodyReader({ json: 16, raw: { 'text/csv': 32 } });

async function body(headers: Record<string, string>, ...chunks: string[]): Promise<unknown> {
  const request = Object.assign(new PassThrough(), { headers, body: undefined as unknown });
  const done = read(request as never);
  chunks.forEach((chunk) => request.write(chunk));
  request.end();
  await done;
  return request.body;
}

const json = { 'content-type': 'Application/JSON; charset=utf-8', 'transfer-encoding': 'chunked' };

test('a body is read as its type says, and only when one was sent', async () => {
  assert.deepEqual(await body(json, '{"a":', '1}'), { a: 1 });
  assert.deepEqual(await body(json), {});
  assert.equal(String(await body({ 'content-type': 'text/csv', 'content-length': '3' }, 'a,b')), 'a,b');
  assert.equal(await body({ 'content-type': 'application/json' }), undefined);
  assert.equal(await body({ 'content-type': 'text/plain', 'content-length': '1' }, 'a'), undefined);
  assert.equal(await body({ 'content-type': 'constructor', 'content-length': '1' }, 'a'), undefined);
});

test('a body that is too long, packed or not an object is refused', async () => {
  for (const [headers, sent, status] of [
    [json, `{"a":"${'a'.repeat(20)}"}`, 413],
    [{ ...json, 'content-length': '17' }, '', 413],
    [{ 'content-type': 'text/csv', 'content-length': '33' }, '', 413],
    [{ 'content-type': 'text/csv', 'transfer-encoding': 'chunked' }, 'a'.repeat(33), 413],
    [{ ...json, 'content-encoding': 'gzip' }, '{}', 415],
    [json, '{', 400],
    [json, '"a"', 400],
  ] as const) {
    await assert.rejects(body(headers, sent), { status }, sent);
  }
  assert.deepEqual(await body({ ...json, 'content-length': '16' }, '{"a":"12345678"}'), { a: '12345678' });
  const endless = Object.assign(new PassThrough(), { headers: json });
  const refused = assert.rejects(read(endless as never), { status: 413 });
  endless.write('a'.repeat(17));
  await refused;
});
