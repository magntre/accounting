import { connectCore, tokenSource } from '../../../../libs/platform/src/index.ts';
import { exit, type Command } from '../command.ts';
import { journalSettings } from '../settings.ts';
import { connectAccounting, journalPost } from './client.ts';
import { needsAPerson, reportLine } from './report.ts';
import { sendJournals } from './send.ts';

export const journalCommands: Record<string, Command> = {
  'journal send': {
    options: ['tenant'],
    act: async (database, values, { say }, env) => {
      const settings = journalSettings(env);
      const core = connectCore(settings.core);
      const accounting = connectAccounting(settings.accounting);
      try {
        const post = journalPost(accounting.send, tokenSource(core.mint), values.tenant!);
        const sent = await sendJournals(database, values.tenant!, post, (one) => say(reportLine(one)));
        if (!sent.length) say('nothing is due');
        return sent.some(needsAPerson) ? exit.refusedInput : exit.done;
      } finally {
        accounting.close();
        core.close();
      }
    },
  },
};
