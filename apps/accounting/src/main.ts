import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.ts';
import { run } from './commands.ts';
import { Database } from './database/database.ts';
import { readBounded } from './input.ts';
import { Ledger } from './ledger.ts';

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
  },
);
