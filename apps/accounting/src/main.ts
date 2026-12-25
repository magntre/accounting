import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.ts';
import { run } from './commands.ts';
import { Database } from './database/database.ts';

process.exitCode = await run(
  process.argv.slice(2),
  process.env,
  { say: (line) => console.log(line), warn: (line) => console.error(line) },
  async () => {
    const context = await NestFactory.createApplicationContext(AppModule.register(process.env), {
      logger: false,
      abortOnError: false,
    });
    return context.get(Database);
  },
);
