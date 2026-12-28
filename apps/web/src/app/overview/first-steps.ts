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

export const unfinished = (steps: readonly Step[] | undefined) => !!steps?.some((step) => !step.done);

type Gst = { readonly registered: boolean; readonly declined: boolean };

function gstStep(gst: Gst | null): Step {
  const state = !gst ? 'Not read' : gst.registered ? 'Done: registered' : gst.declined ? 'Done: not registered' : toDo;
  return { path: '/settings/gst', label: 'Say whether you are registered for GST', state, done: !!gst && (gst.registered || gst.declined) };
}

export function firstSteps(accounts: readonly Account[], opening: OpeningEntry | null, banks: number | null, gst: Gst | null): readonly Step[] {
  const count = ownAccounts(accounts).length ? accounts.length : 0;
  const current = opening && !opening.reversed ? opening : null;
  return [
    {
      path: '/settings/chart',
      label: 'Set up your chart of accounts',
      state: count ? `Done: ${count} ${count === 1 ? 'account' : 'accounts'}` : toDo,
      done: count > 0,
    },
    gstStep(gst),
    {
      path: '/settings/opening',
      label: 'Enter opening balances',
      state: !current ? toDo : current.state === 'booked' ? 'Done' : stateWords(current),
      done: current?.state === 'booked',
    },
    { path: '/settings/unpaid', label: 'Enter unpaid invoices and bills', state: 'If it applies', done: true },
    {
      path: '/bank/accounts',
      label: 'Add a bank account',
      state: banks === null ? 'Not read' : banks ? `Done: ${banks} ${banks === 1 ? 'account' : 'accounts'}` : toDo,
      done: !!banks,
    },
  ];
}
