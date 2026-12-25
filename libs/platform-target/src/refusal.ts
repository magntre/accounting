export type Reason =
  | 'KEY_SET_UNAVAILABLE'
  | 'MISSING_TOKEN'
  | 'MALFORMED'
  | 'UNKNOWN_KEY'
  | 'BAD_SIGNATURE'
  | 'BAD_LIFETIME'
  | 'EXPIRED'
  | 'NOT_YET_VALID'
  | 'WRONG_ISSUER'
  | 'WRONG_AUDIENCE'
  | 'BINDING_MISMATCH'
  | 'METHOD_NOT_LISTED'
  | 'RESTRICTION_NOT_ENFORCED'
  | 'RESTRICTED';

export type LoggedClaims = {
  sub?: string;
  jti?: string;
  iat?: bigint;
  exp?: bigint;
  dimensions?: string[];
};

export type Refusal = { reason: Reason; logged: LoggedClaims };

export function refusal(reason: Reason, logged: LoggedClaims = {}): Refusal {
  return { reason, logged };
}
