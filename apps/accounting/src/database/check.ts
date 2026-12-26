import * as shared from '../../../../libs/database/src/check.ts';
import type { Migration } from './migrations.ts';

export { readFacts, type Facts } from '../../../../libs/database/src/check.ts';

const { tenantPolicy, lookedUp } = shared;

export const expectedTables: shared.Expected = {
  accounts: { policies: [tenantPolicy], triggers: ['keep'] },
  allocations: { policies: [tenantPolicy], triggers: ['empty', 'keep', 'mark'] },
  assistant_clients: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  assistant_proposals: { policies: [tenantPolicy], triggers: ['empty', 'keep'], deletes: true },
  assistant_tokens: { policies: lookedUp.sessions, triggers: [], deletes: true },
  authenticators: { policies: [tenantPolicy], triggers: [], deletes: true },
  balance_dates: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  bank_accounts: { policies: [tenantPolicy], triggers: ['empty', 'keep', 'remove'] },
  bank_feeds: { policies: [tenantPolicy], triggers: ['empty', 'remove'] },
  bank_line_ids: { policies: [tenantPolicy], triggers: ['empty', 'keep', 'remove'] },
  bank_line_versions: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  bank_lines: { policies: [tenantPolicy], triggers: ['coded', 'empty', 'keep', 'remove'] },
  bank_matches: { policies: [tenantPolicy], triggers: ['empty', 'keep', 'release'] },
  bank_pending: { policies: [tenantPolicy], triggers: [], deletes: true },
  bank_uploads: { policies: [tenantPolicy], triggers: ['empty', 'keep', 'remove'] },
  bill_drafts: { policies: [tenantPolicy], triggers: ['empty', 'keep', 'remove'] },
  books: { policies: [tenantPolicy], triggers: [] },
  contacts: { policies: [tenantPolicy], triggers: [] },
  credit_lines: { policies: [tenantPolicy], triggers: ['empty', 'keep', 'mark'] },
  credit_notes: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  deliveries: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  document_lines: { policies: [tenantPolicy], triggers: ['empty', 'keep', 'mark'] },
  documents: { policies: [tenantPolicy], triggers: ['empty', 'keep', 'remove'] },
  events: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  file_links: { policies: [tenantPolicy], triggers: ['empty', 'keep', 'remove'] },
  files: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  gateways: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  held_resolutions: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  journals: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  invoice_payments: { policies: [tenantPolicy], triggers: ['empty', 'keep', 'mark'] },
  history_balances: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  history_files: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  history_imports: { policies: [tenantPolicy], triggers: ['empty', 'keep', 'withdraw'] },
  history_lines: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  identities: { policies: lookedUp.identities, triggers: [] },
  link_codes: { policies: lookedUp.linkCodes, triggers: [] },
  money_movements: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  pay_run_lines: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  pay_runs: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  payroll_accounts: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  posting_lines: { policies: [tenantPolicy], triggers: ['empty', 'keep', 'together'] },
  postings: { policies: [tenantPolicy], triggers: ['empty', 'keep', 'mark', 'release', 'settle'] },
  rates: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  return_items: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  return_decisions: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  return_previews: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  sent_invoices: { policies: [tenantPolicy], triggers: [] },
  sessions: { policies: lookedUp.sessions, triggers: [], deletes: true },
  summary_layouts: { policies: [tenantPolicy], triggers: [] },
  supply_information: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  tax_dues: { policies: [tenantPolicy], triggers: ['empty', 'keep', 'together'] },
  tax_registrations: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  tax_returns: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  tax_rows: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  tax_settings: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  users: { policies: [tenantPolicy], triggers: [] },
};

export function judge(facts: shared.Facts, files: Migration[]): string[] {
  return shared.judge(facts, files, expectedTables);
}
