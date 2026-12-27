import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, get } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { streamed, type Response } from './response.ts';

async function served(parts: () => AsyncGenerator<string>, lasts: number | undefined, read: boolean) {
  let done = 0;
  let noted: string | undefined;
  const released = Promise.withResolvers<void>();
  const server = createServer((_, raw) => {
    const response = Object.assign(raw, { locals: {} }) as unknown as Response;
    const sent = streamed(response, 'a.csv', parts(), () => (done++, (noted = response.locals.error?.class), released.resolve()), lasts);
    response.setHeader('Content-Disposition', sent.getHeaders().disposition as string);
    const body = sent.getStream().on('error', (error) => sent.errorHandler(error, response as never));
    body.pipe(raw);
  });
  server.listen(0);
  await once(server, 'listening');
  const request = get({ port: (server.address() as AddressInfo).port });
  const [answer] = await once(request, 'response');
  const closed = new Promise((resolve) => answer.on('error', () => undefined).once('close', resolve));
  if (read) answer.resume();
  await released.promise;
  answer.resume();
  await closed;
  server.close();
  return { done, whole: answer.complete as boolean, status: answer.statusCode as number, noted, named: answer.headers['content-disposition'] !== undefined };
}

test('a file sent to its end gives its place back once', async () => {
  const short = async function* () {
    yield 'date\r\n';
  };
  assert.deepEqual(await served(short, undefined, true), { done: 1, whole: true, status: 200, noted: undefined, named: true });
});

test('a read that fails part way breaks the answer off, so it cannot pass for a whole file', async () => {
  const failing = async function* () {
    yield 'date\r\n';
    throw new Error('the database is away');
  };
  assert.deepEqual(await served(failing, undefined, true), { done: 1, whole: false, status: 200, noted: 'Error', named: true });
});

test('a read that fails before the first byte is answered as an error, not as a file', async () => {
  const failing = async function* (): AsyncGenerator<string> {
    throw new Error('the database is away');
  };
  assert.deepEqual(await served(failing, undefined, true), { done: 1, whole: true, status: 500, noted: 'Error', named: false });
});

test('a reader that stops reading is cut off and gives its place back', async () => {
  const endless = async function* () {
    for (;;) yield 'x'.repeat(1 << 16);
  };
  assert.deepEqual(await served(endless, 50, false), { done: 1, whole: false, status: 200, noted: 'SendTooSlow', named: true });
});
