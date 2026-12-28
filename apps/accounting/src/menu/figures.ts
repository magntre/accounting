import type { MenuFigures, TaxPeriod } from '../../../../libs/api/src/routes.ts';
import { bankAccounts } from '../bank/accounts.ts';
import { lineCounts } from '../bank/views.ts';
import { openingDate } from '../books/opening-balances.ts';
import type { Database } from '../database/database.ts';
import { today } from '../dates.ts';
import { countDrafts } from '../documents/drafts.ts';
import { planOpeningGst } from '../documents/opening-gst.ts';
import { countHeld } from '../invoices/held.ts';
import { unbookedRuns } from '../pay-runs/take.ts';
import { nextReturn } from '../tax/filing.ts';
import { approveDrafts, readBank, readHeld, readOpening, readPayrollRuns, readPostings, readTaxReturns, type Permission } from '../web/permissions.ts';
import { countRefused } from './refused.ts';

export function dated(next: TaxPeriod, day: string, opening?: string): NonNullable<MenuFigures['gstReturn']> {
  const days = (Date.parse(next.due) - Date.parse(day)) / 86_400_000;
  return { ...next, days, ...(opening && next.start <= opening && { beforeBooks: true as const }) };
}

async function banks(database: Database, tenant: string): Promise<NonNullable<MenuFigures['bankAccounts']>> {
  const accounts = await bankAccounts(database, tenant);
  const counts = await database.withTenant(tenant, (client) => lineCounts(client, tenant));
  return accounts.map(({ id, label }) => {
    const found = counts.find(({ account }) => account === id);
    return { id, label, toCode: found?.open ?? 0, held: found?.held ?? 0, ...(found?.heldLine && { heldLine: found.heldLine }) };
  });
}

async function payRuns(database: Database, tenant: string): Promise<NonNullable<MenuFigures['payRuns']>> {
  const runs = await unbookedRuns(database, tenant);
  const held = runs.filter(({ state }) => state === 'HELD').length;
  const refused = runs.filter(({ reason }) => reason.startsWith('NOT_POSTED')).length;
  return { held, notBooked: runs.length - held - refused, ...(refused && { refused }) };
}

async function gstReturn(database: Database, tenant: string, now: Date): Promise<MenuFigures['gstReturn']> {
  return database.withTenant(tenant, async (client) => {
    const next = await nextReturn(client, tenant);
    if (!next || 'refused' in next) return null;
    const { rows } = await client.query<{ zone: string }>('SELECT time_zone AS zone FROM books WHERE tenant_id = $1', [tenant]);
    return dated(next, today(rows[0]!.zone, now), await openingDate(client, tenant));
  });
}

export async function menuFigures(
  database: Database,
  tenant: string,
  may: (permission: Permission) => boolean,
  now: Date,
): Promise<MenuFigures> {
  const figures: MenuFigures = {};
  if (may(readBank)) figures.bankAccounts = await banks(database, tenant);
  if (may(approveDrafts)) figures.draftBills = await database.withTenant(tenant, (client) => countDrafts(client, tenant));
  if (may(readHeld)) figures.heldInvoices = await database.withTenant(tenant, (client) => countHeld(client, tenant));
  if (may(readPostings)) {
    figures.refusedBookings = await database.withTenant(tenant, (client) => countRefused(client, tenant));
  }
  if (may(readPayrollRuns)) figures.payRuns = await payRuns(database, tenant);
  if (may(readOpening)) figures.openingGst = (await planOpeningGst(database, tenant)) !== undefined;
  if (may(readTaxReturns)) figures.gstReturn = await gstReturn(database, tenant, now);
  return figures;
}
