import { InvalidInput } from '../../../../../nz-values/src/invalid-input.ts';

const earningCodes = ['M', 'ME', 'SB', 'S', 'SH', 'ST', 'SA'];
const taxCodes: ReadonlySet<string> = new Set([...earningCodes.flatMap((code) => [code, `${code} SL`]), 'ND', 'STC']);
const mainCode = /^ME?( SL)?$/;

export function taxCode(value: string): string {
  if (!taxCodes.has(value)) {
    throw new InvalidInput('invalid-tax-code', 'Not a tax code the file takes: use M, ME, SB, S, SH, ST or SA, each with or without SL, or ND or STC.');
  }
  return value;
}

export function isMainTaxCode(code: string): boolean {
  return mainCode.test(code);
}
