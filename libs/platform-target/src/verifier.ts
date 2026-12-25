import { createHash, verify } from 'node:crypto';
import { readClaims, type Claims } from './claims.ts';
import { decodeBase64url, parseObject, type JsonObject } from './json.ts';
import { usableKeys, type KeySet, type KeySource } from './key-set.ts';
import { refusal, type Refusal } from './refusal.ts';
import { dimensionsOf, isIdentity, passes } from './restrictions.ts';

const TOKEN_BYTES = 8192;
const CLOCK_ALLOWANCE_SECONDS = 30n;
const BOUND_LIFETIME_SECONDS = 300n;
const UNBOUND_LIFETIME_SECONDS = 60n;

export type VerifierOptions = {
  issuer: string;
  audience: string;
  enforced: Readonly<Record<string, readonly string[]>>;
  keys: KeySource;
  wallClock: () => number;
  monotonicClock: () => number;
};

export type Call = {
  authorization: readonly string[];
  method: string;
  leaf?: Uint8Array;
  deadline?: number;
};

export type Accepted = {
  claims: Claims;
  permit(object: Readonly<Record<string, string>>): Refusal | undefined;
};

export type Verifier = {
  ready(): boolean;
  verify(call: Call): Promise<Accepted | Refusal>;
};

type Token = { header: JsonObject; payload: Buffer; signature: Buffer; signed: Buffer };

function readToken(authorization: readonly string[]): Token {
  const [value, ...more] = authorization;
  if (more.length > 0 || !value.startsWith('Bearer ')) throw new Error('not one Bearer entry');
  const token = value.slice('Bearer '.length);
  if (Buffer.byteLength(token) > TOKEN_BYTES) throw new Error('too large');
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('not three parts');
  const [header, payload, signature] = parts.map(decodeBase64url);
  return { header: parseObject(header), payload, signature, signed: Buffer.from(`${parts[0]}.${parts[1]}`) };
}

function readHeader(header: JsonObject): { kid: string; restricted: boolean } | undefined {
  const { alg, kid, typ } = header;
  if (Object.keys(header).length !== 3 || alg !== 'ML-DSA-87' || typeof kid !== 'string') return undefined;
  if (typ !== 'magntre+jwt' && typ !== 'magntre-restricted+jwt') return undefined;
  return { kid, restricted: typ === 'magntre-restricted+jwt' };
}

function attempt<T>(read: () => T): T | undefined {
  try {
    return read();
  } catch {
    return undefined;
  }
}

function identified({ sub, jti }: JsonObject) {
  return { sub: isIdentity(sub) ? sub : undefined, jti: isIdentity(jti) ? jti : undefined };
}

export function createVerifier(options: VerifierOptions): Verifier {
  const { issuer, audience, enforced, keys, wallClock, monotonicClock } = options;

  function checkClaims(claims: Claims, call: Call): Refusal | undefined {
    const { sub, jti, iat, exp } = claims;
    const who = { sub, jti };
    const when = { sub, jti, iat, exp };
    const lifetime = exp - iat;
    const longest = claims.cnf ? BOUND_LIFETIME_SECONDS : UNBOUND_LIFETIME_SECONDS;
    if (lifetime <= 0n || lifetime > longest) return refusal('BAD_LIFETIME', when);
    const now = BigInt(Math.trunc(wallClock()));
    if (now > (exp + CLOCK_ALLOWANCE_SECONDS) * 1000n) return refusal('EXPIRED', when);
    if (iat * 1000n > now + CLOCK_ALLOWANCE_SECONDS * 1000n) return refusal('NOT_YET_VALID', when);
    if (claims.iss !== issuer) return refusal('WRONG_ISSUER', who);
    if (claims.aud !== audience) return refusal('WRONG_AUDIENCE', who);
    if (claims.cnf) {
      const presented = call.leaf && createHash('sha384').update(call.leaf).digest('base64url');
      if (presented !== claims.cnf['x5t#S384']) return refusal('BINDING_MISMATCH', who);
    }
    if (!claims.methods.includes(call.method)) return refusal('METHOD_NOT_LISTED', who);
    const dimensions = dimensionsOf(claims.only ?? []);
    const unenforced = dimensions.some(
      (dimension) => !Object.hasOwn(enforced, dimension) || !enforced[dimension].includes(call.method),
    );
    return unenforced ? refusal('RESTRICTION_NOT_ENFORCED', { ...who, dimensions }) : undefined;
  }

  function accept(claims: Claims): Accepted {
    const { sub, jti, only } = claims;
    return {
      claims,
      permit: (object) =>
        only && !passes(only, object)
          ? refusal('RESTRICTED', { sub, jti, dimensions: dimensionsOf(only) })
          : undefined,
    };
  }

  return {
    ready: () => usableKeys(keys.held(), monotonicClock()) !== undefined,
    async verify(call) {
      let set = usableKeys(keys.held(), monotonicClock());
      if (!set) return refusal('KEY_SET_UNAVAILABLE');
      if (call.authorization.length === 0) return refusal('MISSING_TOKEN');
      const token = attempt(() => readToken(call.authorization));
      const header = token && readHeader(token.header);
      if (!token || !header) return refusal('MALFORMED');
      if (!set.has(header.kid)) {
        await keys.refetch(call.deadline).catch(() => undefined);
        set = usableKeys(keys.held(), monotonicClock());
      }
      const key = set?.get(header.kid);
      if (!key) return refusal('UNKNOWN_KEY');
      if (!verify(null, token.signed, key, token.signature)) return refusal('BAD_SIGNATURE');
      const payload = attempt(() => parseObject(token.payload));
      if (!payload) return refusal('MALFORMED');
      const claims = readClaims(payload, header.restricted);
      if (!claims) return refusal('MALFORMED', identified(payload));
      return checkClaims(claims, call) ?? accept(claims);
    },
  };
}
