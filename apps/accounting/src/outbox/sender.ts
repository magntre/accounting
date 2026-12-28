import type { Send } from '../books/submit-opening.ts';
import type { Database } from '../database/database.ts';
import { logged, type LedgerCalls } from '../ledger.ts';
import { patient } from './attempt.ts';
import { deliverPending } from './deliver.ts';
import { postingStore } from './store.ts';

export function sender(database: Database, ledger: LedgerCalls, log: (line: string) => void): Send {
  return async (tenant) => {
    try {
      const delivered = await deliverPending({
        tenant,
        store: postingStore(database, tenant),
        ledger: (posting) => logged(ledger, `command=serve posting=${posting}`, log),
        clock: patient,
      });
      for (const { id, why } of delivered) if (why) log(`posting=${id} tenant=${tenant} stays pending: ${why}`);
    } catch (error) {
      log(`tenant=${tenant} nothing more was sent: ${(error as Error).message}`);
    }
  };
}
