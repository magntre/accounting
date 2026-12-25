import type { PoolClient } from 'pg';
import { record as write, type SignInAction, type Event as Written } from '../../../../libs/signin/src/events.ts';

export type { Actor } from '../../../../libs/signin/src/events.ts';
export const actions = [
  'chart_imported',
  'opening_submitted',
  'tax_set',
  'tax_filed',
  'balance_date_set',
  'books_named',
  'role_set',
  'feed_bound',
  'feed_unbound',
  'coded',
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
  'history_imported',
  'history_withdrawn',
] as const;
export type Action = SignInAction | (typeof actions)[number];

export type Event = Written<Action>;

export const record: (client: PoolClient, event: Event) => Promise<void> = write<Action>;
