export type PersonField = 'ref' | 'name' | 'refs';

export class PersonRefused extends Error {
  readonly field: PersonField;
  readonly index: number | undefined;

  constructor(field: PersonField, message: string, index?: number) {
    super(message);
    this.name = 'PersonRefused';
    this.field = field;
    this.index = index;
  }
}

const reference = /^[A-Za-z0-9_.:/-]{1,128}$/;
const notInAName = /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\u{202a}-\u{202e}\u{2066}-\u{2069}]/u;
const most = 1000;
const longestName = 255;

export function personRef(value: string, index?: number): string {
  if (!reference.test(value)) {
    throw new PersonRefused('ref', 'A reference is 1 to 128 ASCII letters, digits and - _ . : /', index);
  }
  return value;
}

export function personName(value: string): string {
  if (value === '' || [...value].length > longestName || notInAName.test(value)) {
    throw new PersonRefused(
      'name',
      `A name is 1 to ${longestName} characters, with no control character, line separator or direction control.`,
    );
  }
  return value;
}

export function personRefs(values: readonly string[]): readonly string[] {
  if (values.length === 0 || values.length > most) {
    throw new PersonRefused('refs', `Give between 1 and ${most} references.`);
  }
  return values.map(personRef);
}
