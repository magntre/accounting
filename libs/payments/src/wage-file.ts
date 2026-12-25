export type Money = { readonly minor: bigint; readonly currency: string };

export type WageFileOrder = {
  readonly payer: { readonly account: string; readonly name: string };
  readonly createdOn: string;
  readonly payOn: string;
  readonly statement: { readonly particulars: string; readonly code: string; readonly reference: string };
  readonly payments: readonly { readonly account: string; readonly name: string; readonly amount: Money }[];
};

export type WageFile = {
  readonly content: string;
  readonly extension: string;
  readonly count: number;
  readonly total: Money;
};

export type WageFileRefusalCode =
  | 'invalid-account'
  | 'paying-bank-not-supported'
  | 'invalid-text'
  | 'invalid-amount'
  | 'currency-not-supported'
  | 'invalid-date'
  | 'no-payments'
  | 'too-many-payments'
  | 'total-too-large';

export type WageFileField =
  | 'paying account'
  | 'account'
  | 'payer name'
  | 'name'
  | 'particulars'
  | 'code'
  | 'reference'
  | 'amount'
  | 'total'
  | 'payments'
  | 'creation date'
  | 'payment date';

export class WageFileRefused extends Error {
  readonly code: WageFileRefusalCode;
  readonly field: WageFileField;
  readonly row: number | undefined;

  constructor(code: WageFileRefusalCode, field: WageFileField, message: string, row?: number) {
    super(row === undefined ? message : `Payment ${row}: ${message}`);
    this.name = 'WageFileRefused';
    this.code = code;
    this.field = field;
    this.row = row;
  }
}
