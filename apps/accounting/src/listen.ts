import { connectTargetCore, startTarget, type Log } from '../../../libs/platform-target/src/index.ts';
import { bankListener, bankMethods, bankService } from './bank/service.ts';
import type { Database } from './database/database.ts';
import { invoiceMethods, invoiceService } from './invoices/service.ts';
import { payRunMethods, payRunService } from './pay-runs/service.ts';
import { listenSettings } from './settings.ts';

export function startFeedListener(
  settings: ReturnType<typeof listenSettings>,
  maxAgeDays: number,
  database: Database,
  log: Log,
) {
  const { core, ...listening } = settings;
  return startTarget({
    ...listening,
    ...bankListener,
    name: 'accounting',
    core: connectTargetCore(core),
    wallClock: Date.now,
    monotonicClock: () => performance.now(),
    after: (ms, run) => {
      const timer = setTimeout(run, ms);
      return () => clearTimeout(timer);
    },
    random: Math.random,
    table: { ...bankMethods, ...invoiceMethods, ...payRunMethods },
    services: [bankService(database, log), invoiceService(database, log, maxAgeDays), payRunService(database, log)],
    log,
  });
}
