import type { Authenticator, JournalChoices, JournalDetail, JournalEntry } from '../../../libs/api/src/routes.ts';

const nzd = (amount: string) => ({ amount, currency: 'NZD' });

export const journalChoices: JournalChoices = {
  registered: true,
  accounts: [
    { code: '4000', name: 'Advertising', type: 'expense', role: null },
    { code: '8200', name: 'Accrued expenses', type: 'liability', role: null },
  ],
  taxCodes: [
    { code: 'standard_purchase', label: 'GST on expenses', direction: 'purchase', reasons: [], supplyInfo: true },
    { code: 'outside', label: 'Outside GST', direction: 'none', reasons: [], supplyInfo: false },
  ],
};

const accrual: JournalEntry = {
  id: '6b0f3d52-0c8e-4a55-9f0d-2d5a9a7a1c01',
  date: '2026-03-31',
  reason: 'Year end accrual',
  writtenBy: 'Robin Vale',
  writtenAt: '2026-03-31T02:00:00Z',
  state: 'booked',
  entryId: 'entry-9',
  refusal: null,
  undo: null,
  undoRefusal: null,
  lines: [
    { code: '4000', name: 'Advertising', side: 'debit', amount: nzd('230000') },
    { code: '8200', name: 'Accrued expenses', side: 'credit', amount: nzd('230000') },
  ],
};

export const journalList: JournalEntry[] = [
  accrual,
  { ...accrual, id: '6b0f3d52-0c8e-4a55-9f0d-2d5a9a7a1c02', date: '2026-02-28', reason: 'Private use of the ute', undo: 'booked' },
  { ...accrual, id: '6b0f3d52-0c8e-4a55-9f0d-2d5a9a7a1c03', date: '2026-01-31', reason: 'Move bond to prepayments', state: 'refused', refusal: 'PERIOD_LOCKED through 2026-01-31', entryId: null },
];

export const journalDetail: JournalDetail = {
  journal: accrual,
  written: [
    { account: '4000', side: 'debit', amount: nzd('230000'), tax: 'outside' },
    { account: '8200', side: 'credit', amount: nzd('230000'), tax: 'outside' },
  ],
};

export const locked: Authenticator = { setUp: true, enrolled: true, enrolWithoutCode: false, unlockedUntil: null, waitUntil: null, refusedCodes: null };
