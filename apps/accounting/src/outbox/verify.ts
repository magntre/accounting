import { status } from '@grpc/grpc-js';
import type { Entry } from '../../../../libs/ledger/src/index.ts';
import { attempt } from './attempt.ts';
import type { Delivery } from './deliver.ts';
import { entryLine, entryOf, type Posting } from './store.ts';

export type Verified = Posting & { found: 'same' | 'missing' | 'different' };

export async function* verifyBooked({ tenant, store, ledger, clock }: Delivery): AsyncGenerator<Verified> {
  for (const posting of await store.postings({ state: 'booked' })) {
    const lines = (await store.lines(posting.id)).map((line) => entryLine(line, line.ledgerAccount!));
    const saved = entryOf(posting, lines);
    let found: Verified['found'];
    try {
      const read = () => ledger(posting.id).getEntry(tenant, posting.ledger, posting.entryId!);
      found = content(await attempt(read, clock)) === content(saved) ? 'same' : 'different';
    } catch (error) {
      if ((error as { code?: number }).code !== status.NOT_FOUND) throw error;
      found = 'missing';
    }
    yield { ...posting, found };
  }
}

function content({ external_id, posting_date, lines, reverses_entry_id }: Entry): string {
  return JSON.stringify([
    external_id,
    posting_date,
    reverses_entry_id ?? '',
    lines.map(({ account_id, side, amount, currency }) => [account_id, side, amount, currency]),
  ]);
}
