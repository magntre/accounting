import { InvalidInput } from '../../../../nz-values/src/invalid-input.ts';

const primaryWeights = [3, 2, 7, 6, 5, 4, 3, 2];
const secondaryWeights = [7, 4, 3, 2, 5, 2, 7, 6];

function checkDigit(base: string, weights: readonly number[]): number {
  const sum = weights.reduce((total, weight, position) => total + weight * Number(base[position]), 0);
  return (11 - (sum % 11)) % 11;
}

function isValid(digits: string): boolean {
  const number = Number(digits);
  if (number < 10_000_000 || number > 200_000_000) return false;
  const base = digits.slice(0, -1).padStart(8, '0');
  let expected = checkDigit(base, primaryWeights);
  if (expected === 10) expected = checkDigit(base, secondaryWeights);
  return expected === Number(digits.at(-1));
}

export function parseIrdNumber(text: string): string {
  if (!/^[0-9]{8,9}$/.test(text) || !isValid(text)) {
    throw new InvalidInput('invalid-ird-number', 'Not a valid IRD number: check the digits against the IR330.');
  }
  return text.padStart(9, '0');
}
