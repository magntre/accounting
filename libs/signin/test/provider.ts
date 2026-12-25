import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign, type KeyObject } from 'node:crypto';

export const tenantClaim = '{tenantid}';

export type Faults = {
  down?: boolean;
  lost?: boolean;
  claims?: Record<string, unknown>;
  signer?: KeyObject;
  keyIssuer?: string;
};

type Grant = { claims: Record<string, unknown>; challenge: string; redirect: string };

const encoded = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
const newKey = () => ({ kid: randomUUID(), ...generateKeyPairSync('rsa', { modulusLength: 2048 }) });

const firstKey = newKey();

export function testProvider(issuer = 'https://provider.test', published = issuer) {
  const client = { id: 'accounting', secret: 'test-secret' };
  const grants = new Map<string, Grant>();
  const faults: Faults = {};
  const asked: string[] = [];
  let key = firstKey;

  function authorize(address: string, user: { sub: string; email?: string; tid?: string }): string {
    const query = new URL(address).searchParams;
    const code = randomBytes(16).toString('hex');
    const now = Math.floor(Date.now() / 1000);
    const iss = published.replace(tenantClaim, user.tid ?? '');
    const claims = { iss, aud: client.id, iat: now, exp: now + 300, nonce: query.get('nonce'), ...user };
    const redirect = query.get('redirect_uri')!;
    grants.set(code, { claims, challenge: query.get('code_challenge')!, redirect });
    return `${redirect}?${new URLSearchParams({ code, state: query.get('state')! })}`;
  }

  async function token(request: Request): Promise<Response> {
    const form = new URLSearchParams(await request.text());
    const grant = grants.get(form.get('code') ?? '');
    grants.delete(form.get('code') ?? '');
    const challenge = createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url');
    const known = form.get('client_id') === client.id && form.get('client_secret') === client.secret;
    if (!known || !grant || grant.challenge !== challenge || grant.redirect !== form.get('redirect_uri')) {
      return Response.json({ error: 'invalid_grant' }, { status: 400 });
    }
    const signed = `${encoded({ alg: 'RS256', kid: key.kid })}.${encoded({ ...grant.claims, ...faults.claims })}`;
    const signature = sign('sha256', Buffer.from(signed), faults.signer ?? key.privateKey).toString('base64url');
    return Response.json({ access_token: 'unused', token_type: 'Bearer', id_token: `${signed}.${signature}` });
  }

  async function handle(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url);
    asked.push(pathname.split('/').pop()!);
    if (faults.lost) throw new TypeError('fetch failed');
    if (faults.down) return new Response('down', { status: 503 });
    if (pathname.endsWith('/.well-known/openid-configuration')) {
      return Response.json({
        issuer: published,
        authorization_endpoint: `${issuer}/authorize`,
        token_endpoint: `${issuer}/token`,
        jwks_uri: `${issuer}/keys`,
        response_types_supported: ['code'],
        id_token_signing_alg_values_supported: ['RS256'],
      });
    }
    if (pathname.endsWith('/keys')) {
      const jwk = key.publicKey.export({ format: 'jwk' });
      return Response.json({ keys: [{ ...jwk, kid: key.kid, use: 'sig', alg: 'RS256', issuer: faults.keyIssuer }] });
    }
    return token(request);
  }

  return {
    settings: { name: 'test', label: 'Test provider', issuer: new URL(issuer), clientId: client.id, clientSecret: client.secret },
    fetch: async (url: string, init: object) => handle(new Request(url, init as RequestInit)),
    authorize,
    faults,
    asked,
    rotate: () => void (key = newKey()),
  };
}
