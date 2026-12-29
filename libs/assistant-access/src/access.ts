import { generateKeyPairSync, randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import Provider, { errors } from 'oidc-provider';
import { adapters } from './adapters.ts';
import { digestOf, type Ended, type Store } from './store.ts';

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

export type Asked = { client: string; name: string | null; redirectHost: string; local: boolean; scopes: string[] };

const oauth = (name: string) => `/oauth/${name}`;
const endsAt: Record<string, Ended> = { token: 'reused', revocation: 'revoked' };
const running = Provider as unknown as { ctx?: { oidc: { route: string } } };

const minutes = 60;
const days = 24 * 60 * minutes;
const unused = 30 * days;
export const grantSeconds = 90 * days;
export const pendingSeconds = 10 * minutes;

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
    adapter: adapters(store, () => endsAt[running.ctx?.oidc.route ?? '']),
    clientAuthMethods: ['none'],
    responseTypes: ['code'],
    scopes: ['offline_access'],
    cookies: { keys: [randomBytes(32).toString('base64url')] },
    jwks: { keys: [generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ format: 'jwk' })] },
    routes: { authorization: oauth('authorize'), token: oauth('token'), revocation: oauth('revoke'), jwks: oauth('jwks') },
    fetch: settings.fetch ?? globalThis.fetch,
    fetchResponseBodyLimits: { 'client_id metadata document': 5 * 1024 },
    pkce: { required: () => true },
    extraParams: {
      scope(ctx: { oidc: { params: { scope?: string } } }, asked?: string) {
        ctx.oidc.params.scope = asked?.split(' ').filter((scope) => scope !== 'openid').join(' ') || undefined;
      },
    },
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
      pushedAuthorizationRequests: { enabled: false },
      dPoP: { enabled: false },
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
    findAccount: async (ctx: { oidc?: { route?: string } }, account: string) => {
      if (await settings.active(account)) return { accountId: account, claims: () => ({ sub: account }) };
      if (ctx.oidc?.route === 'resume') throw new errors.AccessDenied();
      return undefined;
    },
    issueRefreshToken: (_: unknown, client: { grantTypeAllowed(type: string): boolean }) => {
      return client.grantTypeAllowed('refresh_token');
    },
    rotateRefreshToken: true,
    expiresWithSession: () => false,
    ttl: {
      AuthorizationCode: minutes,
      AccessToken: 15 * minutes,
      Grant: grantSeconds,
      Interaction: pendingSeconds,
      Session: 10 * minutes,
      RefreshToken: (_: unknown, token: { iiat?: number }) => {
        const age = token.iiat ? Math.floor(Date.now() / 1000) - token.iiat : 0;
        return Math.max(1, Math.min(unused, grantSeconds - age));
      },
    },
  });
  provider.proxy = true;
  provider.use(async (ctx, next) => {
    await next();
    if (ctx.oidc?.route !== 'discovery') return;
    const metadata = ctx.body as { scopes_supported: string[] };
    ctx.body = { ...metadata, scopes_supported: metadata.scopes_supported.filter((scope) => scope !== 'openid') };
  });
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

  const pending = async (request: IncomingMessage, response: ServerResponse, id: string) => {
    const details = await provider.interactionDetails(here(request), response).catch((error: unknown) => {
      if (error instanceof errors.SessionNotFound) return undefined;
      throw error;
    });
    return details?.uid === id ? details : undefined;
  };
  const askedScopes = (params: Record<string, string>) => (params.scope ?? '').split(' ');

  return {
    resourceMetadata: metadata,
    permits: allowed,
    handle: (request: IncomingMessage, response: ServerResponse) => serve(here(request), response),
    async asked(request: IncomingMessage, response: ServerResponse, id: string): Promise<Asked | undefined> {
      const details = await pending(request, response, id);
      const client = details && (await provider.Client.find(details.params.client_id!));
      if (!details || !client) return undefined;
      const redirect = details.params.redirect_uri ?? client.redirectUris[0]!;
      return {
        client: client.clientId,
        name: client.clientName ?? null,
        redirectHost: new URL(redirect).host,
        local: loopback(redirect),
        scopes: askedScopes(details.params).filter((scope) => scopes.includes(scope)),
      };
    },
    async allow(
      request: IncomingMessage,
      response: ServerResponse,
      id: string,
      account: string,
      ticked: string[],
      admit: (connection: string) => Promise<boolean> = async () => true,
    ) {
      const details = await pending(request, response, id);
      if (!details) return undefined;
      const { params } = details;
      const grant = new provider.Grant({ accountId: account, clientId: params.client_id! });
      const asked = askedScopes(params);
      const wanted = asked.filter((scope) => scopes.includes(scope));
      grant.addResourceScope(resource, wanted.filter((scope) => ticked.includes(scope)).join(' '));
      const refused = wanted.filter((scope) => !ticked.includes(scope));
      if (refused.length) grant.rejectResourceScope(resource, refused.join(' '));
      if (asked.includes('offline_access')) grant.addOIDCScope('offline_access');
      const grantId = await grant.save();
      const admitted = await admit(digestOf(grantId).toString('hex')).catch(async (error: unknown) => {
        await grant.destroy();
        throw error;
      });
      if (!admitted) {
        await grant.destroy();
        return false;
      }
      return provider.interactionResult(request, response, { login: { accountId: account }, consent: { grantId } });
    },
    async cancel(request: IncomingMessage, response: ServerResponse, id: string) {
      if (!(await pending(request, response, id))) return undefined;
      return provider.interactionResult(request, response, { error: 'access_denied' }, { mergeWithLastSubmission: false });
    },
    async holder(value: string) {
      const token = await provider.AccessToken.find(value);
      if (!token || token.aud !== resource || !(await settings.active(token.accountId))) return undefined;
      if (!(await provider.Grant.find(token.grantId))) return undefined;
      const connection = digestOf(token.grantId).toString('hex');
      return { account: token.accountId, client: token.clientId, scopes: (token.scope ?? '').split(' '), connection };
    },
  };
}
