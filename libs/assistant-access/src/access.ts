import { generateKeyPairSync, randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import Provider, { errors } from 'oidc-provider';
import { adapters } from './adapters.ts';
import type { Store } from './store.ts';

export type Settings = {
  issuer: string;
  resourcePath: string;
  consentPath: string;
  scopes: string[];
  clientHosts: string[];
  store: Store;
  active: (account: string) => Promise<boolean>;
  fetch?: typeof globalThis.fetch;
  failed?: (error: Error, response: ServerResponse) => void;
};

const loopback = (uri: string) => {
  const url = URL.parse(uri);
  return url?.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname) && !url.username && !url.password;
};

function applicationType(redirects: unknown) {
  const uris = Array.isArray(redirects) ? redirects.map(String) : [];
  const ours = uris.every((uri) => uri.startsWith('https://') || loopback(uri));
  return ours && uris.some(loopback) ? 'native' : 'web';
}

const oauth = (name: string) => `/oauth/${name}`;

const minutes = 60;
const days = 24 * 60 * minutes;
const unused = 30 * days;
const longest = 90 * days;

export function assistantAccess(settings: Settings) {
  const { issuer, scopes, clientHosts, store } = settings;
  if (process.env.NODE_USE_ENV_PROXY || process.execArgv.includes('--use-env-proxy')) {
    throw new Error('assistant access cannot check the addresses it fetches from behind an environment proxy');
  }
  const origin = new URL(issuer);
  const resource = `${origin.origin}${settings.resourcePath}`;
  const allowed = (address: string) => {
    const url = URL.parse(address);
    return url?.protocol === 'https:' && clientHosts.includes(url.host);
  };
  const provider = new Provider(issuer, {
    adapter: adapters(store),
    clientAuthMethods: ['none'],
    responseTypes: ['code'],
    scopes: ['offline_access'],
    cookies: { keys: [randomBytes(32).toString('base64url')] },
    jwks: { keys: [generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ format: 'jwk' })] },
    routes: { authorization: oauth('authorize'), token: oauth('token'), revocation: oauth('revoke') },
    fetch: settings.fetch ?? globalThis.fetch,
    fetchResponseBodyLimits: { 'client_id metadata document': 5 * 1024 },
    pkce: { required: () => true },
    extraClientMetadata: {
      properties: ['application_type'],
      validator: (_: unknown, __: string, ___: unknown, client: Record<string, unknown>) => {
        client.application_type = applicationType(client.redirect_uris);
      },
    },
    features: {
      devInteractions: { enabled: false },
      userinfo: { enabled: false },
      rpInitiatedLogout: { enabled: false },
      revocation: {
        enabled: true,
        allowedPolicy: (_: unknown, client: { clientId: string }, held: { clientId?: string }) => held.clientId === client.clientId,
      },
      clientIdMetadataDocument: {
        enabled: true,
        ack: 'draft-03',
        allowFetch: (_: unknown, client: string) => allowed(client),
        allowClient: (_: unknown, client: { clientId: string; redirectUris: string[] }) =>
          allowed(client.clientId) && client.redirectUris.every((uri) => loopback(uri) || allowed(uri)),
      },
      resourceIndicators: {
        enabled: true,
        defaultResource: () => resource,
        useGrantedResource: () => true,
        getResourceServerInfo(_: unknown, asked: string) {
          if (asked !== resource) throw new errors.InvalidTarget();
          return { scope: scopes.join(' '), audience: resource, accessTokenFormat: 'opaque' };
        },
      },
    },
    renderError: (ctx: { type: string; body: string }, out: { error: string; error_description?: string }) => {
      ctx.type = 'text/plain';
      ctx.body = [out.error, out.error_description].filter(Boolean).join(': ');
    },
    interactions: { url: (_: unknown, { uid }: { uid: string }) => `${settings.consentPath}/${uid}` },
    loadExistingGrant: (ctx: { oidc: { result?: { consent?: { grantId?: string } }; provider: Provider } }) => {
      const id = ctx.oidc.result?.consent?.grantId;
      return id ? ctx.oidc.provider.Grant.find(id) : undefined;
    },
    findAccount: async (_: unknown, account: string) => {
      return (await settings.active(account)) ? { accountId: account, claims: () => ({ sub: account }) } : undefined;
    },
    issueRefreshToken: (_: unknown, client: { grantTypeAllowed(type: string): boolean }) => {
      return client.grantTypeAllowed('refresh_token');
    },
    rotateRefreshToken: true,
    expiresWithSession: () => false,
    ttl: {
      AuthorizationCode: minutes,
      AccessToken: 15 * minutes,
      Grant: longest,
      Interaction: 10 * minutes,
      Session: 10 * minutes,
      RefreshToken: (_: unknown, token: { iiat?: number }) => {
        const age = token.iiat ? Math.floor(Date.now() / 1000) - token.iiat : 0;
        return Math.max(1, Math.min(unused, longest - age));
      },
    },
  });
  provider.proxy = true;
  provider.on('server_error', ({ res }, error) => settings.failed?.(error, res));
  const serve = provider.callback();
  const here = (request: IncomingMessage) => {
    request.headers['x-forwarded-proto'] = origin.protocol.slice(0, -1);
    request.headers['x-forwarded-host'] = origin.host;
    return request;
  };
  const metadata = {
    resource,
    authorization_servers: [issuer],
    scopes_supported: scopes,
    bearer_methods_supported: ['header'],
  };

  return {
    resourceMetadata: metadata,
    handle: (request: IncomingMessage, response: ServerResponse) => serve(here(request), response),
    async allow(request: IncomingMessage, response: ServerResponse, account: string, ticked: string[]) {
      const details = await provider.interactionDetails(here(request), response);
      const { params } = details;
      const grant = new provider.Grant({ accountId: account, clientId: params.client_id! });
      const asked = (params.scope ?? '').split(' ');
      grant.addResourceScope(resource, ticked.filter((scope) => scopes.includes(scope) && asked.includes(scope)).join(' '));
      if (asked.includes('offline_access')) grant.addOIDCScope('offline_access');
      const grantId = await grant.save();
      await provider.interactionFinished(request, response, { login: { accountId: account }, consent: { grantId } });
    },
    async holder(value: string) {
      const token = await provider.AccessToken.find(value);
      if (!token || token.aud !== resource || !(await settings.active(token.accountId))) return undefined;
      if (!(await provider.Grant.find(token.grantId))) return undefined;
      return { account: token.accountId, client: token.clientId, scopes: (token.scope ?? '').split(' ') };
    },
  };
}
