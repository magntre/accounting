import * as shared from '../../../../libs/database/src/check.ts';
import type { Migration } from './migrations.ts';

export { readFacts, type Facts } from '../../../../libs/database/src/check.ts';

const { tenantPolicy } = shared;

const unsetSeesNothing =
  "(tenant_id = ( SELECT (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid AS \"nullif\"))";

const wanted = "NULLIF(current_setting('app.lookup'::text, true), ''::text)";
const wantedHash = `( SELECT decode(${wanted}, 'hex'::text) AS decode)`;

function looked(rows: string): string[] {
  return [
    `lookup PERMISSIVE SELECT {public} (${rows})`,
    `tenant PERMISSIVE ALL {public} ${unsetSeesNothing} ${unsetSeesNothing}`,
  ];
}

export const expectedTables: shared.Expected = {
  accounts: { policies: [tenantPolicy], triggers: ['keep'] },
  allocations: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  balance_dates: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  bank_accounts: { policies: [tenantPolicy], triggers: ['empty', 'keep', 'remove'] },
  bank_feeds: { policies: [tenantPolicy], triggers: ['empty', 'remove'] },
  bank_line_ids: { policies: [tenantPolicy], triggers: ['empty', 'keep', 'remove'] },
  bank_line_versions: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  bank_lines: { policies: [tenantPolicy], triggers: ['coded', 'empty', 'keep', 'remove'] },
  bank_matches: { policies: [tenantPolicy], triggers: ['empty', 'keep', 'release'] },
  bank_pending: { policies: [tenantPolicy], triggers: [], deletes: true },
  bank_uploads: { policies: [tenantPolicy], triggers: ['empty', 'keep', 'remove'] },
  books: { policies: [tenantPolicy], triggers: [] },
  contacts: { policies: [tenantPolicy], triggers: [] },
  deliveries: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  document_lines: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  documents: { policies: [tenantPolicy], triggers: ['empty', 'keep', 'remove'] },
  events: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  gateways: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  invoice_payments: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  identities: { policies: looked(`(unlinked_at IS NULL) AND (((issuer || ' '::text) || subject) = ( SELECT ${wanted} AS "nullif"))`), triggers: [] },
  link_codes: { policies: looked(`(used_at IS NULL) AND (code_sha256 = ${wantedHash})`), triggers: [] },
  posting_lines: { policies: [tenantPolicy], triggers: ['empty', 'keep', 'together'] },
  postings: { policies: [tenantPolicy], triggers: ['empty', 'keep', 'release', 'settle'] },
  rates: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  return_items: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  sent_invoices: { policies: [tenantPolicy], triggers: [] },
  sessions: { policies: looked(`token_sha256 = ${wantedHash}`), triggers: [], deletes: true },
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
