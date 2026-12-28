import type { PoolClient } from 'pg';
import type { CodingSupplyInfoHeld, CodingSupplyInfoWithdrawn } from '../../../../libs/api/src/routes.ts';
import { lockPostings } from '../books/opening-balances.ts';
import { isTenant as isUuid, type Database } from '../database/database.ts';
import { isDate, today } from '../dates.ts';
import { refused, type Refused } from '../refusal.ts';
import { codingClaimed, latestCodingSupply, latestSupply, supplyClaimed, supplyHeld, supplyWanted, taxGivenBack } from '../tax/supply.ts';
import { notTakenBack } from '../tax/written-off.ts';
import { record, type Actor } from '../users/events.ts';
import { notHeld, notInBooks } from './unheld.ts';

export type Held = { documentId: string; heldOn: string };
export type Recording = { document: string; heldOn: string; by: Actor; now: Date };
export type Withdrawing = Omit<Recording, 'heldOn'>;

type Flag = { zone: string; recorded: string | null } & Record<'taxed' | 'wanted' | 'held' | 'claimed' | 'givenBack' | 'unheld', boolean>;

async function flagOf(client: PoolClient, tenant: string, document: string): Promise<Flag | undefined> {
  const { rows } = await client.query<Flag>(
    `SELECT b.time_zone AS zone, s.held_on::text AS recorded,
       EXISTS (SELECT FROM tax_rows t WHERE t.tenant_id = d.tenant_id AND t.document_id = d.id AND t.supply_info IS NOT NULL) AS taxed,
       ${supplyWanted('d')} AS wanted, ${supplyHeld('d')} AS held,
       ${supplyClaimed('d')} AS claimed, ${taxGivenBack('d')} AS "givenBack", ${notInBooks('d')} AS unheld
     FROM documents d
     JOIN books b ON b.tenant_id = d.tenant_id
     ${latestSupply('d', 'd.id')}
     WHERE d.tenant_id = $1 AND d.id = $2 AND d.kind = 'bill' AND d.removed_at IS NULL`,
    [tenant, document],
  );
  return rows[0];
}

const addVersion = (client: PoolClient, tenant: string, document: string, heldOn: string | null) =>
  client.query(
    `INSERT INTO supply_information (tenant_id, document_id, held_on, version)
     SELECT $1, $2, $3, coalesce(max(version), 0) + 1 FROM supply_information WHERE tenant_id = $1 AND document_id = $2`,
    [tenant, document, heldOn],
  );

export async function recordSupplyInfo(database: Database, tenant: string, asked: Recording): Promise<Held | Refused | undefined> {
  const { document, heldOn, by, now } = asked;
  if (!isDate(heldOn)) return refused({ code: 'bad_date', column: 'heldOn', message: 'a date is written YYYY-MM-DD' });
  if (!isUuid(document)) return undefined;
  return database.withTenant(tenant, async (client) => {
    await lockPostings(client, tenant);
    const bill = await flagOf(client, tenant, document);
    if (!bill) return undefined;
    if (heldOn > today(bill.zone, now)) {
      return refused({ code: 'bad_date', column: 'heldOn', message: 'the day it was held is not after today' });
    }
    const done = { documentId: document.toLowerCase(), heldOn };
    if (bill.recorded === heldOn) return done;
    if (bill.unheld) return notHeld('bill');
    if (!bill.wanted) {
      return refused({ code: 'held_already', message: 'the supply information of this bill is held already, or it has no tax' });
    }
    await addVersion(client, tenant, document, heldOn);
    await record(client, { tenant, at: now, by, action: 'supply_info_recorded', subject: done.documentId });
    return done;
  });
}

export async function withdrawSupplyInfo(
  database: Database,
  tenant: string,
  { document, by, now }: Withdrawing,
): Promise<{ documentId: string } | Refused | undefined> {
  if (!isUuid(document)) return undefined;
  return database.withTenant(tenant, async (client) => {
    await lockPostings(client, tenant);
    const bill = await flagOf(client, tenant, document);
    if (!bill) return undefined;
    if (bill.unheld) return notHeld('bill');
    if (!bill.taxed) return refused({ code: 'no_tax', message: 'this bill has no tax that needs supply information' });
    const done = { documentId: document.toLowerCase() };
    if (!bill.held) return done;
    if (bill.claimed) {
      return refused({ code: 'claimed', message: 'a return has taken tax of this bill: amend that return instead' });
    }
    if (bill.givenBack) {
      const message = 'a credit note of this bill gave back tax as claimed: its supply information stays held';
      return refused({ code: 'credited', message });
    }
    await addVersion(client, tenant, document, null);
    await record(client, { tenant, at: now, by, action: 'supply_info_withdrawn', subject: done.documentId });
    return done;
  });
}

export type CodingRecording = { line: string; key: string; heldOn: string; by: Actor; now: Date };

export const codingUnheld = (m: string) => `EXISTS (SELECT FROM tax_rows t
    WHERE t.tenant_id = ${m}.tenant_id AND t.match_id = ${m}.id AND t.supply_info <> 'held')`;

type Coding = { match: string; unheld: boolean; recorded: string | null } & Record<'taxed' | 'claimed', boolean>;

async function codingOf(client: PoolClient, tenant: string, line: string, key: string): Promise<{ zone: string; coding?: Coding } | undefined> {
  const found = await client.query<{ zone: string }>(
    `SELECT b.time_zone AS zone FROM bank_lines l JOIN books b ON b.tenant_id = l.tenant_id
     WHERE l.tenant_id = $1 AND l.id = $2 AND l.removed_at IS NULL`,
    [tenant, line],
  );
  const books = found.rows.at(0);
  if (!books) return undefined;
  const { rows } = await client.query<Coding>(
    `SELECT m.id AS match, ${codingUnheld('m')} AS unheld, k.held_on::text AS recorded, ${codingClaimed('m')} AS claimed,
       EXISTS (SELECT FROM tax_rows t WHERE t.tenant_id = m.tenant_id AND t.match_id = m.id AND t.supply_info IS NOT NULL) AS taxed
     FROM bank_matches m
     JOIN postings p ON p.tenant_id = m.tenant_id AND p.id = m.posting_id
     ${latestCodingSupply('m', 'm.id')}
     WHERE m.tenant_id = $1 AND m.line_id = $2 AND p.external_id = $3 AND m.released_at IS NULL
       AND ${notTakenBack('p')}`,
    [tenant, line, key],
  );
  return { zone: books.zone, coding: rows.at(0) };
}

const notCoded = () => refused({ code: 'not_coded', message: 'the line has no coding with this key that counts' });

const addCodingVersion = (client: PoolClient, tenant: string, match: string, heldOn: string | null) =>
  client.query(
    `INSERT INTO coding_supply_information (tenant_id, match_id, held_on, version)
     SELECT $1, $2, $3, coalesce(max(version), 0) + 1 FROM coding_supply_information WHERE tenant_id = $1 AND match_id = $2`,
    [tenant, match, heldOn],
  );

export async function recordCodingSupplyInfo(
  database: Database,
  tenant: string,
  { line, key, heldOn, by, now }: CodingRecording,
): Promise<CodingSupplyInfoHeld | Refused | undefined> {
  if (!isDate(heldOn)) return refused({ code: 'bad_date', column: 'heldOn', message: 'a date is written YYYY-MM-DD' });
  if (!isUuid(line)) return undefined;
  return database.withTenant(tenant, async (client) => {
    await lockPostings(client, tenant);
    const found = await codingOf(client, tenant, line, key);
    if (!found) return undefined;
    const { zone, coding } = found;
    if (!coding) return notCoded();
    if (heldOn > today(zone, now)) {
      return refused({ code: 'bad_date', column: 'heldOn', message: 'the day it was held is not after today' });
    }
    const done = { bankLineId: line.toLowerCase(), heldOn };
    if (coding.recorded === heldOn) return done;
    if (coding.recorded || !coding.unheld) {
      return refused({ code: 'held_already', message: 'the supply information of this coding is held already, or it has no tax' });
    }
    await addCodingVersion(client, tenant, coding.match, heldOn);
    await record(client, { tenant, at: now, by, action: 'supply_info_recorded', subject: coding.match });
    return done;
  });
}

export async function withdrawCodingSupplyInfo(
  database: Database,
  tenant: string,
  { line, key, by, now }: Omit<CodingRecording, 'heldOn'>,
): Promise<CodingSupplyInfoWithdrawn | Refused | undefined> {
  if (!isUuid(line)) return undefined;
  return database.withTenant(tenant, async (client) => {
    await lockPostings(client, tenant);
    const found = await codingOf(client, tenant, line, key);
    if (!found) return undefined;
    const { coding } = found;
    if (!coding) return notCoded();
    if (!coding.taxed) return refused({ code: 'no_tax', message: 'this coding has no tax that needs supply information' });
    const done = { bankLineId: line.toLowerCase() };
    if (!coding.recorded) {
      if (coding.unheld) return done;
      const message = 'this line was coded with its supply information held: undo the coding instead';
      return refused({ code: 'held_at_coding', message });
    }
    if (coding.claimed) {
      return refused({ code: 'claimed', message: 'a return has taken tax of this coding: amend that return instead' });
    }
    await addCodingVersion(client, tenant, coding.match, null);
    await record(client, { tenant, at: now, by, action: 'supply_info_withdrawn', subject: coding.match });
    return done;
  });
}
