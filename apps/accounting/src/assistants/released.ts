import { createHash } from 'node:crypto';
import { addedSince, tickReads, tickScopes, type Addition, type Levels } from '../../../../libs/api/src/assistant-ticks.ts';
import type { AssistantScope } from '../../../../libs/api/src/routes.ts';
import { marks, writtenByOthers, type ToolName } from './marks.ts';

export type Released = {
  levels: Record<AssistantScope, number>;
  ticks: Record<string, string>;
  tools: Partial<Record<ToolName, string>>;
};

export const released: Released | null = null;

export const tickOfTool: Record<ToolName, AssistantScope> = {
  list_accounts: 'books.reports',
  list_bank_accounts: 'books.bank',
  list_bank_lines: 'books.bank',
  trial_balance: 'books.reports',
  account_lines: 'books.reports',
  profit_and_loss: 'books.reports',
  balance_sheet: 'books.reports',
  coding_choices: 'books.prepare',
  prepare_coding: 'books.prepare',
  prepare_conversion: 'books.prepare',
  year_marked_final: 'books.reports',
  list_refused_bookings: 'books.reports',
};

const digest = (parts: string[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 16);

export function releasedView(levels: Record<AssistantScope, number>, list: readonly Addition[]): Released {
  const added = addedSince(levels as Levels, tickScopes, list);
  const words = (tick: AssistantScope) => [tickReads[tick], ...list.filter((each) => each.tick === tick && !added.includes(each)).map((each) => each.words)];
  const tools = (Object.keys(marks) as ToolName[])
    .filter((tool) => !added.some((each) => each.tools?.includes(tool)))
    .map((tool) => {
      const later = added.flatMap((each) => each.fields?.[tool] ?? []);
      const fields = writtenByOthers(tool, 'theirs', 'named', 'ours').filter((field) => !later.includes(field));
      return [tool, digest([tickOfTool[tool], ...fields.sort()])];
    });
  return { levels, ticks: Object.fromEntries(tickScopes.map((tick) => [tick, digest(words(tick))])), tools: Object.fromEntries(tools) };
}
