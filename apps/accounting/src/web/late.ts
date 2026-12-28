import { Logger } from '@nestjs/common';
import { lateFor } from '../books/late.ts';
import type { Late } from '../books/first-open-day.ts';
import type { Database } from '../database/database.ts';
import { isDate } from '../dates.ts';
import type { Reads } from '../reports/trial-balance.ts';
import { ApiError } from './errors.ts';
import { ledgerFailure } from './report-queries.ts';

export const ledgerReads = Symbol('ledger reads');

const logger = new Logger('LateBooking');

export function requestedLate(database: Database, ledger: Reads | null, tenant: string, bookOn: unknown): Promise<Late> {
  if (bookOn !== undefined && (typeof bookOn !== 'string' || !isDate(bookOn))) throw new ApiError('bad_request');
  const warn = (line: string) => logger.warn(`tenant ${tenant}: ${line}`);
  return lateFor({ database, ledger }, tenant, bookOn, warn).catch((error: unknown) => {
    throw ledgerFailure(error);
  });
}
