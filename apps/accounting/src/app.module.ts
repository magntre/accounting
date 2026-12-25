import { Module, type DynamicModule } from '@nestjs/common';
import pg from 'pg';
import { Database } from './database/database.ts';
import { connectionTimeout, serverSettings, type Env } from './settings.ts';

@Module({})
export class AppModule {
  static register(env: Env): DynamicModule {
    const database = {
      provide: Database,
      useFactory: () => {
        const pool = new pg.Pool({ ...serverSettings(env), connectionTimeoutMillis: connectionTimeout });
        pool.on('error', (error) => console.error(`database connection lost: ${error.message}`));
        return new Database(pool);
      },
    };
    return { module: AppModule, providers: [database], exports: [database] };
  }
}
