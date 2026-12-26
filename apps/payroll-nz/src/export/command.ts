import { writeNewFile } from '../../../../libs/database/src/export/new-file.ts';
import { exit, type Command } from '../command.ts';
import { named } from '../users/commands.ts';
import { isEmployer, noteExport, snapshot } from './export.ts';
import { NotThisExport } from './load.ts';
import { restore } from './restore.ts';

export const exportCommand: Command = {
  options: ['tenant', 'out', 'by'],
  act: async (database, { tenant, out, by }, output) => {
    const { say, warn } = output;
    if (!named(by!, output)) return exit.refusedInput;
    if (!(await isEmployer(database, tenant!))) {
      warn('there is no employer with this tenant id');
      return exit.refusedInput;
    }
    const began = new Date();
    const stop = new AbortController();
    const abort = () => stop.abort();
    process.once('SIGINT', abort).once('SIGTERM', abort);
    try {
      const written = await snapshot(database, tenant!, began, (chunks) => {
        async function* noted() {
          await noteExport(database, tenant!, by!, began);
          yield* chunks;
        }
        return writeNewFile(out!, noted(), stop.signal);
      });
      if (written === 'exists') {
        warn(`${out} already exists, and is not overwritten`);
        return exit.refusedInput;
      }
    } finally {
      process.off('SIGINT', abort).off('SIGTERM', abort);
    }
    say(`written to ${out}: it holds everyone's pay and personal details, unencrypted`);
    return exit.done;
  },
};

export const restoreCommand: Command = {
  options: ['tenant', 'in', 'by'],
  act: async (database, values, output) => {
    const { say, warn } = output;
    if (!named(values.by!, output)) return exit.refusedInput;
    try {
      const rows = await restore(database, { tenant: values.tenant!, archive: values.in!, operator: values.by!, at: new Date() });
      say(`restored ${rows} rows`);
      return exit.done;
    } catch (error) {
      const { code, table, column, constraint } = error as { code?: string; table?: string; column?: string; constraint?: string };
      if (code === 'ENOENT') warn(`there is no file ${values.in}`);
      else if (constraint === 'identities_one_tenant') warn('a user of the export already signs in to another employer here');
      else if (error instanceof NotThisExport) warn(error.message);
      else if (code && /^[0-9A-Z]{5}$/.test(code)) {
        warn(`the database did not take the export (${[code, table, column, constraint].filter(Boolean).join(' ')}), and nothing was restored`);
        return exit.failed;
      } else throw error;
      return exit.refusedInput;
    }
  },
};
