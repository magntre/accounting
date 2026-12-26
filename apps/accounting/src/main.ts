import 'reflect-metadata';
import { once } from 'node:events';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.ts';
import { run } from './commands.ts';
import { Database } from './database/database.ts';
import { readBounded } from './input.ts';
import { connect, Ledger } from './ledger.ts';
import { rateSettings } from './fx/settings.ts';
import { startFeedListener } from './listen.ts';
import { ledgerDelivers, listenSettings } from './settings.ts';
import { startWeb } from './web/serve.ts';
import { webSettings } from './web/settings.ts';

function stopSignal(): AbortSignal {
  const stopping = new AbortController();
  const stop = () => {
    process.off('SIGTERM', stop).off('SIGINT', stop);
    stopping.abort();
  };
  process.on('SIGTERM', stop).on('SIGINT', stop);
  return stopping.signal;
}

process.exitCode = await run(
  process.argv.slice(2),
  process.env,
  { say: (line) => console.log(line), warn: (line) => console.error(line) },
  {
    open: async (needs) => {
      const context = await NestFactory.createApplicationContext(AppModule.register(process.env, needs), {
        logger: false,
        abortOnError: false,
      });
      return { database: context.get(Database), ledger: needs.ledger ? context.get<Ledger>(Ledger) : undefined };
    },
    input: (maxBytes) => readBounded(process.stdin, maxBytes),
    serve: async (database) => {
      const settings = webSettings(process.env);
      for (const warning of settings.warnings) console.error(warning);
      const stopped = once(stopSignal(), 'abort');
      const { ACCOUNTING_CORE_ADDRESS: core, ACCOUNTING_LEDGER_ADDRESS: address } = process.env;
      const delivers = ledgerDelivers(process.env);
      const ledger = core || address ? connect(process.env) : undefined;
      if (!ledger) console.error('warning: no ledger is configured, so bookings stay pending until outbox run or outbox deliver');
      const web = await startWeb(settings, database, (line) => console.log(line), { ledger, delivers });
      console.log(`serving ${settings.origin.origin}`);
      console.log(`redirect address for the sign-in providers: ${new URL('/auth/callback', settings.origin).href}`);
      await stopped;
      await web.close();
      ledger?.close();
    },
    listen: async (database) => {
      const settings = listenSettings(process.env);
      const stopped = once(stopSignal(), 'abort');
      const listener = await startFeedListener(settings, rateSettings(process.env).maxAgeDays, database, (event, fields) =>
        console.log(JSON.stringify({ event, ...fields })),
      );
      await stopped;
      await listener.stop();
    },
    stopSignal,
  },
);
