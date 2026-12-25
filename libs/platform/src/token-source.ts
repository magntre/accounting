export type MintRequest = { target: string; tenant: string; methods: string[] };
export type Minted = { token: string; expires_in: string };
export type Mint = (request: MintRequest) => Promise<Minted>;
export type TokenSource = (request: MintRequest, fresh?: boolean) => Promise<string>;

const renewWithin = 30_000;

export function tokenSource(mint: Mint, now: () => number = Date.now): TokenSource {
  const held = new Map<string, { token: Promise<string>; renewAt: number }>();
  return (request, fresh) => {
    const key = JSON.stringify([request.target, request.tenant, [...request.methods].sort()]);
    const current = held.get(key);
    if (current && !fresh && now() < current.renewAt) return current.token;

    const asked = now();
    const entry = {
      renewAt: Infinity,
      token: mint(request).then(
        (minted) => {
          entry.renewAt = asked + Number(minted.expires_in) * 1000 - renewWithin;
          return minted.token;
        },
        (error) => {
          if (held.get(key) === entry) held.delete(key);
          throw error;
        },
      ),
    };
    held.set(key, entry);
    return entry.token;
  };
}
