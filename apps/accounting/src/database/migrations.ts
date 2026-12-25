import type { Client } from 'pg';
import * as shared from '../../../../libs/database/src/migrations.ts';

const owner = { lock: 'magntre.accounting.migrate', server: 'accounting_server' };

export function loadMigrations(): shared.Migration[] {
  return shared.loadMigrations(new URL('../../migrations/', import.meta.url));
}

export function migrate(client: Client, files: shared.Migration[], done?: (name: string) => void): Promise<string[]> {
  return shared.migrate(client, files, owner, done);
}

export { pendingMigrations, type Migration } from '../../../../libs/database/src/migrations.ts';
