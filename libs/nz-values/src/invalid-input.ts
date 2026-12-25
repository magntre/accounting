export class InvalidInput extends Error {
  readonly code: 'invalid-amount' | 'invalid-date' | 'invalid-ird-number' | 'invalid-tax-code' | 'invalid-leave' | 'invalid-rate' | 'invalid-file-field' | 'invalid-choice' | 'no-file-layout-for-date';

  constructor(code: InvalidInput['code'], message: string) {
    super(message);
    this.name = 'InvalidInput';
    this.code = code;
  }
}
