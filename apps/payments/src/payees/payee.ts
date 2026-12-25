export type PayeeField = 'ref' | 'name' | 'refs';

export class PayeeRefused extends Error {
  readonly field: PayeeField;
  readonly index: number | undefined;

  constructor(field: PayeeField, message: string, index?: number) {
    super(message);
    this.name = 'PayeeRefused';
    this.field = field;
    this.index = index;
  }
}

const reference = /^[A-Za-z0-9_.:/-]{1,128}$/;
const most = 1000;
const longestName = 200;

export function payeeRef(value: string, index?: number): string {
  if (!reference.test(value)) {
    throw new PayeeRefused('ref', 'A reference is 1 to 128 ASCII letters, digits and - _ . : /', index);
  }
  return value;
}

export function payeeName(value: string): string {
  const length = [...value].length;
  if (length > longestName || value.trim() === '' || /[\p{Cc}\p{Cs}]/u.test(value)) {
    throw new PayeeRefused('name', `A name is 1 to ${longestName} characters, not only spaces, with no control character.`);
  }
  return value;
}

export function payeeRefs(values: readonly string[]): readonly string[] {
  if (values.length === 0 || values.length > most) {
    throw new PayeeRefused('refs', `Give between 1 and ${most} references.`);
  }
  return values.map(payeeRef);
}
