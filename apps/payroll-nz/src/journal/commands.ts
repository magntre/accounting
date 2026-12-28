import { setTimeout } from 'node:timers/promises';
import type { Database } from '../../../../libs/database/src/database.ts';
import type { Env } from '../../../../libs/database/src/settings.ts';
import { connectCore, tokenSource } from '../../../../libs/platform/src/index.ts';
import { parseDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import { exit, type Command } from '../command.ts';
import { journalSettings } from '../settings.ts';
import { connectAccounting, journalPost } from './client.ts';
import { needsAPerson, reportLine, stillToBook } from './report.ts';
import { keepSending } from './loop.ts';
import { sendAgain, sendJournals, type Sent } from './send.ts';
import { keepMissingJournals, recordLost } from './store.ts';

function connect(database: Database, env: Env, tenant: string) {
  const settings = journalSettings(env);
  const core = connectCore(settings.core);
  const accounting = connectAccounting(settings.accounting);
  const post = journalPost(accounting.send, tokenSource(core.mint), tenant);
  return {
    send: (tell?: (sent: Sent) => void) => sendJournals(database, tenant, post, tell),
    again: (since: string, tell: (sent: Sent) => void) => sendAgain(database, tenant, since, post, tell),
    close: () => {
      accounting.close();
      core.close();
    },
  };
}

export const journalCommands: Record<string, Command> = {
  'journal send': {
    options: ['tenant'],
    act: async (database, values, { say }, env) => {
      const journal = connect(database, env, values.tenant!);
      try {
        const sent = await journal.send((one) => say(reportLine(one)));
        if (!sent.length) say('nothing is due');
        return sent.some(needsAPerson) ? exit.refusedInput : exit.done;
      } finally {
        journal.close();
      }
    },
  },
  'journal again': {
    options: ['tenant', 'since'],
    act: async (database, values, { say }, env) => {
      const since = parseDate(values.since!);
      const journal = connect(database, env, values.tenant!);
      try {
        const sent = await journal.again(since, (one) => say(reportLine(one)));
        if (!sent.length) say(`nothing was booked on or after ${since}`);
        if (stillToBook(sent)) say('run it again until every run that was booked answers BOOKED');
        return stillToBook(sent) ? exit.refusedInput : exit.done;
      } finally {
        journal.close();
      }
    },
  },
  'journal run': {
    options: ['tenant'],
    act: async (database, values, { say, warn }, env) => {
      const journal = connect(database, env, values.tenant!);
      const stopping = new AbortController();
      const stop = () => stopping.abort();
      process.once('SIGTERM', stop).once('SIGINT', stop);
      try {
        say('payroll-nz sends approved pay runs to the books');
        await keepSending(
          { round: journal.send, wait: (milliseconds, signal) => setTimeout(milliseconds, undefined, { signal }), say, warn },
          stopping.signal,
        );
        return exit.done;
      } finally {
        journal.close();
      }
    },
  },
  'journal lost': {
    options: ['tenant', 'run'],
    act: async (database, values, { say }) => {
      const recorded = await recordLost(database, values.tenant!, values.run!);
      say(
        recorded
          ? 'the next send books this run in place of the one accounting holds'
          : 'nothing was recorded: accounting has not answered ID_IN_USE for this run',
      );
      return recorded ? exit.done : exit.refusedInput;
    },
  },
  'journal keep': {
    options: ['tenant'],
    act: async (database, values, { say }) => {
      say(`journals kept: ${await keepMissingJournals(database, values.tenant!)}`);
      return exit.done;
    },
  },
};
