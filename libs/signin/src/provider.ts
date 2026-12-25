import * as openid from 'openid-client';
import type { Clock } from './clock.ts';
import type { ProviderSettings } from './settings.ts';

export type Identity = { issuer: string; subject: string; email: string | null; authenticatedAt?: number };
export type Checks = { state: string; nonce: string; verifier: string };
export type Fetch = openid.CustomFetch;

export class ProviderUnavailable extends Error {}
export class TokenRefused extends Error {}

const retryAfter = 30_000;

export function checkTenant(
  claims: { iss: string; tid?: unknown },
  keyIssuer: string | undefined,
  templated: boolean,
  allowed: string[] | undefined,
): void {
  if (!templated && !allowed) return;
  const tid = typeof claims.tid === 'string' ? claims.tid.toLowerCase() : '';
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(tid)) throw new TokenRefused('no tenant id');
  if (allowed && !allowed.includes(tid)) throw new TokenRefused('tenant not allowed');
  if (templated && keyIssuer?.replace('{tenantid}', String(claims.tid)) !== claims.iss) {
    throw new TokenRefused('the key is not of this issuer');
  }
}

export function newChecks(): Checks {
  return { state: openid.randomState(), nonce: openid.randomNonce(), verifier: openid.randomPKCECodeVerifier() };
}

export function isUnreachable(error: unknown): boolean {
  const { name, code, message } = (error ?? {}) as { name?: string; code?: string; message?: string };
  return error instanceof ProviderUnavailable || name === 'TimeoutError' || code === 'OAUTH_TIMEOUT' || message === 'fetch failed';
}

export class Provider {
  readonly settings: ProviderSettings;
  #now: Clock;
  #fetch?: Fetch;
  #found?: Promise<openid.Configuration>;
  #failed = -Infinity;

  constructor(settings: ProviderSettings, now: Clock, fetch?: Fetch) {
    this.settings = settings;
    this.#now = now;
    this.#fetch = fetch;
  }

  async authorize(redirect: string, { state, nonce, verifier }: Checks, again = false): Promise<string> {
    const configuration = await this.#configuration();
    return openid.buildAuthorizationUrl(configuration, {
      redirect_uri: redirect,
      scope: 'openid email',
      state,
      nonce,
      code_challenge: await openid.calculatePKCECodeChallenge(verifier),
      code_challenge_method: 'S256',
      ...(again && { prompt: 'login' }),
    }).href;
  }

  async identify(callback: URL, { state, nonce, verifier }: Checks): Promise<Identity> {
    const configuration = await this.#configuration();
    const tokens = await openid.authorizationCodeGrant(configuration, callback, {
      expectedState: state,
      expectedNonce: nonce,
      pkceCodeVerifier: verifier,
      idTokenExpected: true,
    });
    const claims = tokens.claims()!;
    const { kid } = JSON.parse(Buffer.from(tokens.id_token!.split('.')[0]!, 'base64url').toString());
    const key = openid.getJwksCache(configuration)?.jwks.keys.find((found) => found.kid === kid);
    const templated = configuration.serverMetadata().issuer.includes('{tenantid}');
    checkTenant(claims, (key as { issuer?: string } | undefined)?.issuer, templated, this.settings.tenants);
    const email = typeof claims.email === 'string' && /^\P{Cc}{1,254}$/u.test(claims.email) ? claims.email : null;
    const authenticatedAt = typeof claims.auth_time === 'number' ? claims.auth_time : undefined;
    return { issuer: claims.iss, subject: claims.sub, email, ...(authenticatedAt && { authenticatedAt }) };
  }

  async #configuration(): Promise<openid.Configuration> {
    if (!this.#found) {
      if (this.#now() - this.#failed < retryAfter) throw new ProviderUnavailable();
      const { issuer, clientId, clientSecret } = this.settings;
      const options = { timeout: 5, execute: [openid.enableNonRepudiationChecks], [openid.customFetch]: this.#fetch };
      this.#found = openid.discovery(issuer, clientId, clientSecret, undefined, options).catch((cause) => {
        this.#found = undefined;
        this.#failed = this.#now();
        throw new ProviderUnavailable(undefined, { cause });
      });
    }
    return this.#found;
  }
}
