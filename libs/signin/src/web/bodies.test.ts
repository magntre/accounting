import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { bodyReader, steadyBytes } from './bodies.ts';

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

const pace = { bytesPerSecond: 10, graceSeconds: 2 };

function uploading(length: number) {
  const request = new PassThrough();
  return { request, done: steadyBytes(request as never, length, pace) };
}

test('an upload is collected into one buffer of its declared length', async () => {
  const { request, done } = uploading(6);
  request.write('abc');
  request.end('def');
  assert.equal(String(await done), 'abcdef');
});

test('an upload longer or shorter than declared is refused', async () => {
  const long = uploading(2);
  long.request.end('abc');
  await assert.rejects(long.done, { status: 413 });
  const short = uploading(4);
  short.request.end('abc');
  await assert.rejects(short.done, { status: 400 });
});

test('an upload that trickles is cut off after the grace, and a steady one is not', async (context) => {
  context.mock.timers.enable({ apis: ['setInterval', 'Date'] });
  const steady = uploading(100);
  const trickle = uploading(100);
  const cut = assert.rejects(trickle.done, { status: 408 });
  for (let second = 0; second < 8; second += 1) {
    steady.request.write('x'.repeat(10));
    if (second === 0) trickle.request.write('x'.repeat(10));
    await new Promise((resolve) => setImmediate(resolve));
    context.mock.timers.tick(1000);
  }
  await cut;
  steady.request.end('x'.repeat(20));
  assert.equal((await steady.done).length, 100);
});
