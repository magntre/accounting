import type { Account, OpeningEntry } from '../books/books-api.ts';
import { ownAccounts } from '../books/own-accounts.ts';
import { stateWords } from '../books/opening-texts.ts';

export interface Step {
  readonly path: string;
  readonly label: string;
  readonly state: string;
  readonly done: boolean;
}

const toDo = 'To do';

export function firstSteps(accounts: readonly Account[], opening: OpeningEntry | null, banks: number | null): readonly Step[] {
  const count = ownAccounts(accounts).length ? accounts.length : 0;
  const current = opening && !opening.reversed ? opening : null;
  return [
    {
      path: '/settings/chart',
      label: 'Import a chart of accounts',
      state: count ? `Done: ${count} ${count === 1 ? 'account' : 'accounts'}` : toDo,
      done: count > 0,
    },
    {
      path: '/settings/opening',
      label: 'Enter opening balances',
      state: !current ? toDo : current.state === 'booked' ? 'Done' : stateWords(current),
      done: current?.state === 'booked',
    },
    {
      path: '/bank/accounts',
      label: 'Add a bank account',
      state: banks === null ? 'Not read' : banks ? `Done: ${banks} ${banks === 1 ? 'account' : 'accounts'}` : toDo,
      done: !!banks,
    },
  ];
}

export const summaryLine = (steps: readonly Step[]) => (steps.every((step) => step.done) ? 'Set-up is done.' : 'First steps');
