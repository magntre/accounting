import type { Client } from 'pg';
import * as shared from '../../../../libs/database/src/migrations.ts';

const owner = { lock: 'magntre.payroll_nz.migrate', server: 'payroll_nz_server' };

export function loadMigrations(): shared.Migration[] {
  return shared.loadMigrations(new URL('../../migrations/', import.meta.url));
}

export function migrate(client: Client, files: shared.Migration[], done?: (name: string) => void): Promise<string[]> {
  return shared.migrate(client, files, owner, done);
}
