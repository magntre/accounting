import { connectTargetCore, startTarget, type Log } from '../../../libs/platform-target/src/index.ts';
import type { Database } from '../../../libs/database/src/database.ts';
import { filingListener, filingMethods, filingService } from './filing/service.ts';
import type { listenSettings } from './settings.ts';

export function startFilingListener(settings: ReturnType<typeof listenSettings>, database: Database, log: Log) {
  const { core, pageOrigin, ...listening } = settings;
  return startTarget({
    ...listening,
    ...filingListener,
    name: 'ird-nz',
    core: connectTargetCore(core),
    wallClock: Date.now,
    monotonicClock: () => performance.now(),
    after: (ms, run) => {
      const timer = setTimeout(run, ms);
      return () => clearTimeout(timer);
    },
    random: Math.random,
    table: filingMethods,
    services: [filingService(database, pageOrigin, log)],
    log,
  });
}
