import { errors } from 'oidc-provider';
import { digestOf, kinds, type Ended, type Kind, type Store } from './store.ts';

const stored = (kind: string): kind is Kind => (kinds as readonly string[]).includes(kind);

const most = 1000;

function pending() {
  const held = new Map<string, { payload: Record<string, unknown>; until: number }>();
  const read = (id: string) => {
    const found = held.get(id);
    return found && found.until > Date.now() ? found.payload : undefined;
  };
  return {
    async upsert(id: string, payload: Record<string, unknown>, expiresIn: number) {
      held.delete(id);
      for (const [key, { until }] of held) if (until <= Date.now() || held.size >= most) held.delete(key);
      held.set(id, { payload, until: Date.now() + expiresIn * 1000 });
    },
    find: async (id: string) => read(id),
    findByUid: async (uid: string) => [...held.keys()].map(read).find((payload) => payload?.uid === uid),
    findByUserCode: async () => undefined,
    async consume(id: string) {
      const found = read(id);
      if (found) found.consumed = Math.floor(Date.now() / 1000);
    },
    async destroy(id: string) {
      held.delete(id);
    },
    async revokeByGrantId() {},
  };
}

function kept(kind: Kind, store: Store, why: () => Ended | undefined) {
  const end = (grant: string) => store.end(digestOf(grant), why());
  return {
    async upsert(id: string, payload: Record<string, unknown>, expiresIn: number) {
      const { jti: _, ...data } = payload;
      const account = String(data.accountId);
      const grant = digestOf(kind === 'Grant' ? id : String(data.grantId));
      await store.keep(kind, digestOf(id), { account, grant, data, expiresIn });
    },
    async find(id: string) {
      const found = await store.find(kind, digestOf(id));
      return found && { ...found.data, jti: id, ...(found.used ? { consumed: true } : {}) };
    },
    findByUid: async () => undefined,
    findByUserCode: async () => undefined,
    async consume(id: string) {
      if (await store.use(kind, digestOf(id))) return;
      const found = await store.find(kind, digestOf(id));
      if (found) await end(String(found.data.grantId));
      throw new errors.InvalidGrant('already used');
    },
    destroy: (id: string) => (kind === 'Grant' ? end(id) : store.remove(kind, digestOf(id))),
    revokeByGrantId: end,
  };
}

export function adapters(store: Store, why: () => Ended | undefined) {
  const made = new Map<string, ReturnType<typeof pending>>();
  return (kind: string) => {
    if (stored(kind)) return kept(kind, store, why);
    const adapter = made.get(kind) ?? pending();
    made.set(kind, adapter);
    return adapter;
  };
}
