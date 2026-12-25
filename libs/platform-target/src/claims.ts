import { isObject, type JsonObject } from './json.ts';
import { isIdentity, isRestriction, type Rule } from './restrictions.ts';

export type Claims = {
  iss: string;
  aud: string;
  sub: string;
  tenant: string;
  methods: string[];
  iat: bigint;
  exp: bigint;
  jti: string;
  cnf?: { 'x5t#S384': string };
  only?: Rule[];
};

const METHOD_PATH = /^\/[A-Za-z_]\w*(\.[A-Za-z_]\w*)*\/[A-Za-z_]\w*$/;

function isTime(value: unknown): value is bigint {
  return typeof value === 'bigint' && value === BigInt.asIntN(64, value);
}

function isMethods(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length >= 1 &&
    value.length <= 16 &&
    value.every((method) => typeof method === 'string' && METHOD_PATH.test(method))
  );
}

function isConfirmation(value: unknown): value is { 'x5t#S384': string } {
  if (!isObject(value) || Object.keys(value).length !== 1) return false;
  const thumbprint = value['x5t#S384'];
  return typeof thumbprint === 'string' && /^[A-Za-z0-9_-]{64}$/.test(thumbprint);
}

export function readClaims(payload: JsonObject, restricted: boolean): Claims | undefined {
  const { iss, aud, sub, tenant, methods, iat, exp, jti, cnf, only } = payload;
  if (!isIdentity(iss) || !isIdentity(aud) || !isIdentity(sub) || !isIdentity(tenant) || !isIdentity(jti)) return undefined;
  if (!isMethods(methods) || !isTime(iat) || !isTime(exp)) return undefined;
  const claims: Claims = { iss, aud, sub, tenant, methods, iat, exp, jti };
  if (Object.hasOwn(payload, 'cnf')) {
    if (!isConfirmation(cnf)) return undefined;
    claims.cnf = cnf;
  }
  if (Object.hasOwn(payload, 'only') !== restricted) return undefined;
  if (restricted) {
    if (!isRestriction(only)) return undefined;
    claims.only = only;
  }
  return claims;
}
