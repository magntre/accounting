import { runner } from '../../../libs/sending/src/commands.ts';
import { judge } from './database/check.ts';
import { loadMigrations, migrate } from './database/migrations.ts';
import { listPeople } from './persons/store.ts';
import { insecure, migratorSettings, serverSettings } from './settings.ts';

export const run = runner({
  name: 'ird-nz',
  prefix: 'IRD_NZ',
  insecure,
  migratorSettings,
  serverSettings,
  loadMigrations,
  migrate,
  judge,
  pages: { title: 'People', column: 'IRD number', missing: 'Not given', list: listPeople },
});
