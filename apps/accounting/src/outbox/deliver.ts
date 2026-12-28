import { status, type ServiceError } from '@grpc/grpc-js';
import type { LedgerCalls } from '../ledger.ts';
import { attempt, type Clock } from './attempt.ts';
import { accountKey, entryLine, entryOf, type Posting, type PostingStore, type Settled } from './store.ts';

export type Posts = Pick<LedgerCalls, 'createLedger' | 'createAccount' | 'appendEntry' | 'getEntry' | 'getBalance'>;

export type Delivery = {
  tenant: string;
  store: PostingStore;
  ledger: (posting: string) => Posts;
  clock: Clock;
};
export type Delivered = Posting & { why?: string };

export async function deliverPending(delivery: Delivery) {
  const delivered: Delivered[] = [];
  for (const posting of await delivery.store.postings({ state: 'pending' })) {
    const lockedThrough = async () => {
      const calls = delivery.ledger(posting.id);
      const [line] = await delivery.store.lines(posting.id);
      const balance = await attempt(
        () => calls.getBalance(delivery.tenant, posting.ledger, line!.ledgerAccount!, posting.date),
        delivery.clock,
      );
      return balance.locked_through;
    };
    let claimed: boolean | Settled;
    try {
      claimed = await delivery.store.claim(posting, lockedThrough);
    } catch (error) {
      delivered.push({ ...posting, why: (error as Error).message });
      continue;
    }
    if (!claimed) continue;
    const done = await deliver(delivery, posting, claimed);
    delivered.push(done);
    if (done.state === 'pending') break;
  }
  await delivery.store.holdUnbooked();
  return delivered;
}

async function deliver({ tenant, store, ledger, clock }: Delivery, posting: Posting, claimed: true | Settled): Promise<Delivered> {
  const calls = ledger(posting.id);
  try {
    if (claimed !== true) return await store.settle(posting.id, claimed);
    const opened = new Map<string, string>();
    const lines = [];
    for (const line of await store.lines(posting.id)) {
      let account = line.ledgerAccount ?? opened.get(line.account);
      if (!account) {
        const key = accountKey(line.account);
        account = await attempt(() => calls.createAccount(tenant, posting.ledger, key, 'BALANCE_RULE_NONE'), clock);
        await store.openAccount(line.account, account);
        opened.set(line.account, account);
      }
      lines.push(entryLine(line, account));
    }
    const entry = entryOf(posting, lines);
    const outcome = await attempt(() => calls.appendEntry(tenant, posting.ledger, entry), clock).then(
      (entryId): Settled => ({ state: 'booked', entryId }),
      refusal,
    );
    return await store.settle(posting.id, outcome);
  } catch (error) {
    return { ...posting, why: (error as Error).message };
  }
}

function refusal(error: ServiceError): Settled {
  const trailer = (name: string) => error.metadata?.get(name)[0]?.toString();
  if (error.code === status.ALREADY_EXISTS) return { state: 'conflicted', entryId: trailer('magntre-entry-id') };
  if (error.code !== status.FAILED_PRECONDITION && error.code !== status.INVALID_ARGUMENT) throw error;
  const through = trailer('magntre-locked-through');
  const code = trailer('magntre-refusal') ?? status[error.code];
  const by = trailer('magntre-reversed-by-entry-id');
  return { state: 'refused', refusal: [code, through && `through ${through}`, by && `by ${by}`].filter(Boolean).join(' ') };
}
