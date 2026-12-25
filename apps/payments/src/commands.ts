import { runner } from '../../../libs/sending/src/commands.ts';
import { judge } from './database/check.ts';
import { loadMigrations, migrate } from './database/migrations.ts';
import { listPayees } from './payees/store.ts';
import { insecure, migratorSettings, serverSettings } from './settings.ts';

export const run = runner({
  name: 'payments',
  prefix: 'PAYMENTS',
  insecure,
  migratorSettings,
  serverSettings,
  loadMigrations,
  migrate,
  judge,
  pages: { title: 'Payees', column: 'Bank account', missing: 'Not given', list: listPayees },
});
