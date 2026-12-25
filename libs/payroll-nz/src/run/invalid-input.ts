export class InvalidInput extends Error {
  readonly code: 'invalid-amount' | 'invalid-date' | 'invalid-ird-number';

  constructor(code: InvalidInput['code'], message: string) {
    super(message);
    this.name = 'InvalidInput';
    this.code = code;
  }
}
