import { connectTargetCore, startTarget, type Log } from '../../../libs/platform-target/src/index.ts';
import type { Database } from '../../../libs/database/src/database.ts';
import { paymentListener, paymentMethods, paymentService } from './payment/service.ts';
import type { listenSettings } from './settings.ts';

export function startPaymentListener(settings: ReturnType<typeof listenSettings>, database: Database, log: Log) {
  const { core, pageOrigin, ...listening } = settings;
  return startTarget({
    ...listening,
    ...paymentListener,
    name: 'payments',
    core: connectTargetCore(core),
    wallClock: Date.now,
    monotonicClock: () => performance.now(),
    after: (ms, run) => {
      const timer = setTimeout(run, ms);
      return () => clearTimeout(timer);
    },
    random: Math.random,
    table: paymentMethods,
    services: [paymentService(database, pageOrigin, log)],
    log,
  });
}
