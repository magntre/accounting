import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer as plain, type IncomingMessage, type ServerResponse } from 'node:http';
import { createServer } from 'node:https';
import { Client, StreamableHTTPClientTransport, UnauthorizedError } from '@modelcontextprotocol/client';
import { UnauthorizedError as EarlierUnauthorizedError } from '@modelcontextprotocol/sdk/client/auth.js';
import { Client as EarlierClient } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport as EarlierTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { app } from './person.ts';

const host = 'https://assistant.test';
const loopback = 'http://127.0.0.1:8765/callback';
const hosted = `${host}/callback`;

export type Library = 'current' | 'earlier';

const documents: Record<string, object> = Object.fromEntries(
  [['/client.json', 'Rehearsal assistant', hosted], ['/desktop.json', 'Rehearsal desktop assistant', loopback]].map(
    ([path, name, redirect]) => [path, {
      client_id: `${host}${path}`,
      client_name: name,
      redirect_uris: [redirect],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    }],
  ),
);

export function listen(say: (line: string) => void) {
  const answer = (request: IncomingMessage, response: ServerResponse) => {
    const path = new URL(request.url ?? '/', host).pathname;
    const document = documents[path];
    if (document) {
      say(`server fetched ${path}, accept: ${request.headers.accept ?? 'none'}`);
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(document));
    } else response.writeHead(path === '/callback' ? 200 : 404, { 'content-type': 'text/plain' }).end('received');
  };
  const tls = { cert: readFileSync('/tls/assistant.pem'), key: readFileSync('/tls/assistant.key') };
  const servers = [createServer(tls, answer).listen(443), plain(answer).listen(8765, '127.0.0.1')];
  return () => servers.forEach((server) => (server.closeAllConnections(), server.close()));
}

const logged = (who: string, say: (line: string) => void) => async (input: string | URL | Request, init?: RequestInit) => {
  const request = new Request(input, init);
  const response = await fetch(request);
  const url = new URL(request.url);
  const sent = ['mcp-protocol-version', 'mcp-method', 'mcp-name']
    .flatMap((name) => request.headers.has(name) ? [`${name}=${request.headers.get(name)}`] : []);
  const got = ['content-type', 'www-authenticate', 'mcp-session-id', 'retry-after']
    .flatMap((name) => response.headers.has(name) ? [`${name}=${response.headers.get(name)}`] : []);
  const error = response.status >= 400 ? ` body=${(await response.clone().text()).slice(0, 300)}` : '';
  say(`${who}: ${request.method} ${url.pathname} [${sent.join(' ')}] -> ${response.status} [${got.join(' ')}]${error}`);
  return response;
};

class Held {
  saved: any;
  information: any;
  verifier = '';
  sent = '';
  asked?: URL;
  readonly clientMetadataUrl: string;
  readonly redirectUrl: string;

  constructor(redirect: string) {
    this.redirectUrl = redirect;
    this.clientMetadataUrl = `${host}${redirect === loopback ? '/desktop.json' : '/client.json'}`;
  }

  get clientMetadata() {
    return documents[new URL(this.clientMetadataUrl).pathname] as { redirect_uris: string[] };
  }

  state = () => (this.sent = randomUUID());
  clientInformation = () => this.information;
  saveClientInformation = (information: unknown) => void (this.information = information);
  tokens = () => this.saved;
  saveTokens = (tokens: unknown) => void (this.saved = tokens);
  redirectToAuthorization = (url: URL) => void (this.asked = url);
  saveCodeVerifier = (verifier: string) => void (this.verifier = verifier);
  codeVerifier = () => this.verifier;
}

export async function connect(
  library: Library,
  who: string,
  redirect: string,
  approve: (address: URL, back: string) => Promise<URL>,
  say: (line: string) => void,
) {
  const held = new Held(redirect);
  const options = { authProvider: held, fetch: logged(who, say) };
  const address = new URL(`${app}/api/mcp`);
  const about = { name: who, version: '1' };
  const open = (): { client: any; transport: any } => library === 'current'
    ? { client: new Client(about, { versionNegotiation: { mode: 'auto' } }), transport: new StreamableHTTPClientTransport(address, options) }
    : { client: new EarlierClient(about), transport: new EarlierTransport(address, options) };
  const first = open();
  const refused = await first.client.connect(first.transport).then(() => undefined, (error: unknown) => error);
  if (!(refused instanceof UnauthorizedError || refused instanceof EarlierUnauthorizedError)) {
    throw new Error(`${who} was not sent to sign in`, { cause: refused });
  }
  say(`${who}: asks ${held.asked!.pathname} with ${[...held.asked!.searchParams.keys()].join(', ')}; scope "${held.asked!.searchParams.get('scope')}"`);
  const back = await approve(held.asked!, redirect);
  if (back.searchParams.get('state') !== held.sent) throw new Error(`${who}: the state did not come back`);
  const code = back.searchParams.get('code');
  if (!code) throw new Error(`${who}: no code came back: ${back.search}`);
  say(`${who}: callback carries ${[...back.searchParams.keys()].join(', ')}`);
  await first.transport.finishAuth(library === 'current' ? back.searchParams : code);
  const { client, transport } = open();
  await client.connect(transport);
  const call = async (name: string, args: object = {}): Promise<any> => client.callTool({ name, arguments: args });
  const tools = async (): Promise<string[]> => (await client.listTools()).tools.map(({ name }: { name: string }) => name);
  return { held, client, code, call, tools };
}
