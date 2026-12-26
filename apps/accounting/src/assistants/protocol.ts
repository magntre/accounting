export const stateless = '2026-07-28';
export const initialised = '2025-11-25';

export type Listed = { name: string; description: string; inputSchema: object };
export type Called = { ok: boolean; content: object };
export type Served = { tools: Listed[]; call: (name: string, args: unknown) => Promise<Called | undefined> };
export type Claimed = { version?: string; method?: string; name?: string };
export type Reply = { status: number; body?: object };

type Id = string | number | null;
type Message = { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: Record<string, unknown> };

const codes = {
  parse: -32700,
  request: -32600,
  method: -32601,
  params: -32602,
  header: -32020,
  version: -32022,
};

const info = { name: 'magntre-accounting', version: '1' };
const capabilities = { tools: {} };
const supported = [stateless, initialised];
const versionKey = 'io.modelcontextprotocol/protocolVersion';
const capabilitiesKey = 'io.modelcontextprotocol/clientCapabilities';

const failed = (status: number, id: Id, code: number, message: string, data?: object): Reply => ({
  status,
  body: { jsonrpc: '2.0', id, error: { code, message, ...(data && { data }) } },
});

export const unreadable = (): Reply => failed(400, null, codes.parse, 'the message is not JSON');

function refusedStateless(id: Id, method: string, params: Record<string, unknown>, claimed: Claimed): Reply | undefined {
  const meta = (params._meta ?? {}) as Record<string, unknown>;
  const version = meta[versionKey];
  if (typeof version !== 'string') return failed(400, id, codes.params, `_meta needs ${versionKey}`);
  const named = method === 'tools/call' ? params.name : claimed.name;
  if (claimed.version !== version || claimed.method !== method || claimed.name !== named) {
    return failed(400, id, codes.header, 'the headers do not match the message');
  }
  if (version !== stateless) {
    return failed(400, id, codes.version, 'unsupported protocol version', { supported, requested: version });
  }
  if (typeof meta[capabilitiesKey] !== 'object' || meta[capabilitiesKey] === null) return failed(400, id, codes.params, `_meta needs ${capabilitiesKey}`);
  return undefined;
}

export async function reply(message: unknown, claimed: Claimed, served: Served): Promise<Reply> {
  const { jsonrpc, id, method, params = {} } = (message ?? {}) as Message;
  const wellFormed = jsonrpc === '2.0' && typeof method === 'string' && typeof params === 'object' && params !== null;
  const known = typeof id === 'string' || typeof id === 'number';
  if (!wellFormed || (id !== undefined && !known)) return failed(400, null, codes.request, 'not one request or notification');
  if (id === undefined) return { status: 202 };
  const modern = claimed.version === stateless || (params._meta as Record<string, unknown> | undefined)?.[versionKey] !== undefined;
  if (modern) {
    const refused = refusedStateless(id as Id, method, params, claimed);
    if (refused) return refused;
  } else if (claimed.version !== undefined && claimed.version !== initialised) {
    return failed(400, id as Id, codes.version, 'unsupported protocol version', { supported, requested: claimed.version });
  }
  const answered = (result: object): Reply => ({
    status: 200,
    body: {
      jsonrpc: '2.0',
      id,
      result: modern ? { resultType: 'complete', ...result, _meta: { 'io.modelcontextprotocol/serverInfo': info } } : result,
    },
  });
  const cached = modern ? { ttlMs: 0, cacheScope: 'private' } : {};
  if (modern && method === 'server/discover') return answered({ supportedVersions: supported, capabilities, ...cached });
  if (!modern && method === 'initialize') return answered({ protocolVersion: initialised, capabilities, serverInfo: info });
  if (!modern && method === 'ping') return answered({});
  if (method === 'tools/list') return answered({ tools: served.tools, ...cached });
  if (method === 'tools/call') {
    const { name, arguments: args = {} } = params;
    const called = typeof name === 'string' ? await served.call(name, args) : undefined;
    if (!called) return failed(200, id as Id, codes.params, 'there is no such tool');
    const content = [{ type: 'text', text: JSON.stringify(called.content) }];
    return answered({ content, ...(called.ok && { structuredContent: called.content }), isError: !called.ok });
  }
  return failed(modern ? 404 : 200, id as Id, codes.method, 'there is no such method');
}
