import type { PoolClient } from 'pg';
import type { AuthenticatorAction } from '../../../../libs/signin/src/authenticator.ts';
import { record as write, type SignInAction, type Event as Written } from '../../../../libs/signin/src/events.ts';

export type { Actor } from '../../../../libs/signin/src/events.ts';
export const actions = [
  'chart_imported',
  'opening_submitted',
  'tax_set',
  'tax_filed',
  'tax_amendment_requested',
  'tax_amendment_accepted',
  'tax_amendment_declined',
  'balance_date_set',
  'books_named',
  'role_set',
  'feed_bound',
  'feed_unbound',
  'bank_account_added',
  'bank_mapping_changed',
  'coded',
  'journal_booked',
  'undone',
  'items_imported',
  'item_removed',
  'supply_info_recorded',
  'rates_imported',
  'line_same',
  'line_different',
  'file_imported',
  'upload_removed',
  'line_excluded',
  'line_included',
  'report_line_set',
  'gateway_set',
  'exported',
  'payroll_account_set',
  'history_imported',
  'history_withdrawn',
  'authenticator_code_issued',
  'authenticator_enrolled',
  'authenticator_replaced',
  'authenticator_removed',
  'authenticator_resealed',
  'file_added',
  'file_attached',
  'file_detached',
  'bill_drafted',
  'bill_draft_changed',
  'bill_draft_discarded',
  'bill_approved',
  'assistant_allowed',
  'assistant_cancelled',
  'contact_added',
  'contact_changed',
  'assistant_withdrawn',
  'assistant_reuse_seen',
  'proposal_prepared',
] as const;
export type Action = SignInAction | AuthenticatorAction | (typeof actions)[number];

export type Event = Written<Action>;

export const record: (client: PoolClient, event: Event) => Promise<void> = write<Action>;
