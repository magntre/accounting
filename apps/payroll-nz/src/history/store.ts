import type { Database } from '../../../../libs/database/src/database.ts';
import { storedEmployments } from '../employments/store.ts';
import { storedDays } from '../opening-days/store.ts';
import { storedLeave } from '../opening-leave/store.ts';
import { storedPayments, storedSwitch } from '../opening-pay/store.ts';
import { showHistory } from './show.ts';

export async function history(database: Database, tenant: string, employee: string): Promise<readonly string[] | undefined> {
  return database.withTenant(tenant, async (client) => {
    const recorded = {
      employments: await storedEmployments(client, tenant),
      payments: await storedPayments(client, tenant, employee),
      days: await storedDays(client, tenant, employee),
      leave: await storedLeave(client, tenant, employee),
    };
    return showHistory(recorded, employee, await storedSwitch(client, tenant));
  });
}
