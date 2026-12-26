import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reply, type Claimed, type Served } from './protocol.ts';

const served: Served = {
  tools: [{ name: 'list', description: 'All', inputSchema: { type: 'object' } }],
  call: async (name) => (name === 'list' ? { ok: true, content: { all: [] } } : name === 'no' ? { ok: false, content: { code: 'forbidden' } } : undefined),
};

const asked = (method: string, params?: object, id: unknown = 1) => ({ jsonrpc: '2.0', method, ...(id !== null && { id }), ...(params && { params }) });
const meta = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} };
const headers = (method: string, name?: string): Claimed => ({ version: '2026-07-28', method, name });

async function answer(message: unknown, claimed: Claimed = {}) {
  const { status, body } = await reply(message, claimed, served);
  const { result, error } = (body ?? {}) as { result?: Record<string, unknown>; error?: { code: number } };
  return { status, result, code: error?.code };
}

test('a client of 2025-11-25 initialises, lists and calls', async () => {
  const started = await answer(asked('initialize', { protocolVersion: '2024-11-05' }));
  assert.equal(started.result!['protocolVersion'], '2025-11-25');
  assert.deepEqual(await answer(asked('notifications/initialized', undefined, null)), { status: 202, result: undefined, code: undefined });
  assert.deepEqual((await answer(asked('tools/list'), { version: '2025-11-25' })).result, { tools: served.tools });
  assert.deepEqual((await answer(asked('tools/call', { name: 'list' }))).result, {
    content: [{ type: 'text', text: '{"all":[]}' }],
    structuredContent: { all: [] },
    isError: false,
  });
  const refused = (await answer(asked('tools/call', { name: 'no' }))).result!;
  assert.deepEqual([refused['isError'], 'structuredContent' in refused], [true, false]);
});

test('a client of 2026-07-28 discovers, lists and calls without a session', async () => {
  const found = (await answer(asked('server/discover', { _meta: meta }), headers('server/discover'))).result!;
  assert.deepEqual([found['resultType'], found['supportedVersions']], ['complete', ['2026-07-28', '2025-11-25']]);
  const listed = (await answer(asked('tools/list', { _meta: meta }), headers('tools/list'))).result!;
  assert.deepEqual([listed['resultType'], listed['ttlMs'], listed['cacheScope']], ['complete', 0, 'private']);
  const called = await answer(asked('tools/call', { name: 'list', _meta: meta }), headers('tools/call', 'list'));
  assert.equal(called.result!['isError'], false);
});

test('what is not understood is refused with the code of the specification', async () => {
  const cases: [unknown, Claimed, number, number][] = [
    [[asked('tools/list')], {}, 400, -32600],
    [asked('tools/list', undefined, {}), {}, 400, -32600],
    [asked('resources/list'), {}, 200, -32601],
    [asked('tools/list'), { version: '2024-11-05' }, 400, -32022],
    [asked('tools/call', { name: 'other' }), {}, 200, -32602],
    [asked('tools/list'), headers('tools/list'), 400, -32602],
    [asked('tools/list', { _meta: meta }), headers('tools/call'), 400, -32020],
    [asked('tools/call', { name: 'list', _meta: meta }), headers('tools/call', 'other'), 400, -32020],
    [asked('tools/list', { _meta: meta }), {}, 400, -32020],
    [
      asked('tools/list', { _meta: { ...meta, 'io.modelcontextprotocol/protocolVersion': '2027-01-01' } }),
      { version: '2027-01-01', method: 'tools/list' },
      400,
      -32022,
    ],
    [asked('initialize', { _meta: meta }), headers('initialize'), 404, -32601],
  ];
  for (const [message, claimed, status, code] of cases) {
    const got = await answer(message, claimed);
    assert.deepEqual([got.status, got.code], [status, code], JSON.stringify(message));
  }
});
