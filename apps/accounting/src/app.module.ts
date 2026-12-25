import { Module, type DynamicModule, type Provider } from '@nestjs/common';
import pg from 'pg';
import { Database } from './database/database.ts';
import { connect, Ledger } from './ledger.ts';
import { connectionTimeout, serverSettings, type Env } from './settings.ts';

@Module({})
export class AppModule {
  static register(env: Env, { ledger }: { ledger: boolean }): DynamicModule {
    const database: Provider = {
      provide: Database,
      useFactory: () => {
        const pool = new pg.Pool({ ...serverSettings(env), connectionTimeoutMillis: connectionTimeout });
        pool.on('error', (error) => console.error(`database connection lost: ${error.message}`));
        return new Database(pool);
      },
    };
    const connection: Provider = { provide: Ledger, useFactory: () => connect(env, (line) => console.error(line)) };
    const providers = ledger ? [database, connection] : [database];
    return { module: AppModule, providers, exports: providers };
  }
}
