const taxByHand = 'Work this pay out with Inland Revenue guide IR335 and file it with Inland Revenue.';
const leaveByHand = 'Work this leave out with the Holidays Act guidance at employment.govt.nz and record it outside the app.';

export const refusals = {
  'salaried-pay': { what: 'Salaried pay', byHand: taxByHand, onlyByHand: true },
  'casual-or-fixed-term': { what: 'Casual or fixed-term work with 8% holiday pay', byHand: leaveByHand, onlyByHand: true },
  'child-support': { what: 'Child support deductions', byHand: taxByHand, onlyByHand: true },
  'tax-code-cae-edw-nsw': { what: 'Tax codes CAE, EDW and NSW', byHand: taxByHand, onlyByHand: true },
  'cash-up-or-closedown': { what: 'Cashing up leave or a closedown', byHand: leaveByHand, onlyByHand: true },
  'commission-or-piece-rate': { what: 'Commission or piece rates', byHand: leaveByHand, onlyByHand: true },
  'schedular-payment': { what: 'Schedular payments (WT and NRCT)', byHand: taxByHand, onlyByHand: true },
  'parental-leave': { what: 'Parental leave in the last 12 months', byHand: leaveByHand, onlyByHand: true },
  'acc-first-week': { what: 'The first week of an ACC injury', byHand: leaveByHand, onlyByHand: true },
  'redundancy-or-retiring-pay': { what: 'Redundancy or retiring pay', byHand: taxByHand, onlyByHand: true },
  'share-scheme': { what: 'Employee share schemes', byHand: taxByHand, onlyByHand: true },
  'payroll-giving': { what: 'Payroll giving', byHand: taxByHand, onlyByHand: true },
  'family-tax-credits': { what: 'Family tax credits', byHand: taxByHand, onlyByHand: true },
  'slcir-or-slbor': { what: 'Extra student loan deductions (SLCIR and SLBOR)', byHand: taxByHand, onlyByHand: true },
  'part-period-salary': { what: 'A part pay period for salaried staff', byHand: taxByHand, onlyByHand: true },
  'leave-in-advance': { what: 'Paying leave in advance', byHand: leaveByHand, onlyByHand: true },
  'leave-advance-above-final-pay': { what: 'Recovering holiday pay paid in advance beyond what final pay covers', byHand: leaveByHand, onlyByHand: true },
  'public-holiday-transfer': { what: 'A public holiday moved by agreement, in whole or in part', byHand: leaveByHand, onlyByHand: true },
  'public-holidays-not-entered': {
    what: 'A year with no public holiday dates entered',
    byHand: 'Check the dates at employment.govt.nz and update the app once they are entered.',
  },
  'no-rules-for-date': {
    what: 'A date the app has no rules for yet',
    byHand: `${taxByHand} Or update the app once rules for that date are published.`,
    onlyByHand: true,
  },
  'minimum-wage-not-entered': {
    what: 'A date with no minimum wage entered',
    byHand: 'Check the rate at employment.govt.nz and update the app once it is published.',
  },
  'employment-leave-act-2026': {
    what: 'Leave from 6 August 2028, under the Employment Leave Act 2026',
    byHand: 'Work this leave out under that Act, with the guidance at employment.govt.nz, and record it outside the app.',
    onlyByHand: true,
  },
  'kiwisaver-inside-the-pay': {
    what: 'A KiwiSaver employer contribution taken from inside the pay agreed',
    byHand: 'Work this pay out with the guidance on agreed employment packages at ird.govt.nz and file it with Inland Revenue.',
    onlyByHand: true,
  },
  'student-loan-on-extra-pay-alone': {
    what: 'An extra pay on its own run for someone repaying a student loan',
    byHand: 'Put it in the same run as the wages for the pay period, or work it out with Inland Revenue guide IR335.',
  },
  'below-minimum-wage': {
    what: 'Pay below the minimum wage',
    byHand: 'Raise each rate to at least the minimum wage: a higher rate for other hours does not make up for it.',
  },
  'board-or-lodging-over-the-cap': {
    what: 'A deduction for board or lodging above its limit under the Minimum Wage Act',
    byHand: 'Lower it to the cash value agreed, or with none agreed to 15% (board) or 5% (lodging) of the period at the minimum wage.',
  },
  'pay-period-not-whole-weeks-or-fortnights': {
    what: 'Pay fixed by the week, or other than by hour or day, for a period that is not whole weeks or fortnights',
    byHand: 'Check each week or fortnight by hand against the weekly or fortnightly minimum rate.',
  },
  'minimum-wage-exemption-permit': {
    what: 'Pay under a minimum wage exemption permit',
    byHand: 'Work the pay out by hand at the rate on the permit.',
    onlyByHand: true,
  },
  'accommodation-benefit': { what: 'Accommodation provided as a benefit and not paid in money', byHand: taxByHand, onlyByHand: true },
  'overseas-living-costs': { what: 'Accommodation and other costs of living overseas', byHand: taxByHand, onlyByHand: true },
  'holiday-lump-sum-as-leave': {
    what: 'Holiday pay paid out at the end of employment entered as leave',
    byHand: 'Enter it as an extra pay, or give the day the leave was taken: in the pay period, or since the last pay.',
  },
  'lower-wage-conditions-not-confirmed': {
    what: 'The starting-out or training wage without its conditions confirmed',
    byHand:
      'Confirm for this pay that the conditions in clause 3 of the Minimum Wage Order 2026 are met, or pay at least the adult minimum wage. ' +
      'None of these workers supervises or trains others. Starting-out: 16 or 17 with under 6 months with this employer; ' +
      '18 or 19 after 6 months or more on a specified benefit, with under 6 months of employment since; or 16 to 19 required by contract ' +
      'to train for at least 40 credits a year. Training: 20 or over, a trainee required by contract to train for at least 60 credits a year.',
  },
  'alternative-holiday-exchanged': { what: 'An alternative holiday exchanged for payment', byHand: leaveByHand, onlyByHand: true },
  'deduction-without-consent': {
    what: 'A deduction with no recorded consent',
    byHand: 'Record the written consent or the law that requires the deduction, or leave it out.',
  },
} as const;

export type RefusalCode = keyof typeof refusals;

export class Refusal extends Error {
  readonly code: RefusalCode;

  constructor(code: RefusalCode) {
    const { what, byHand } = refusals[code];
    super(`${what}: not handled by this app. ${byHand}`);
    this.name = 'Refusal';
    this.code = code;
  }
}
