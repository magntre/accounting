export type JsonObject = { [name: string]: unknown };

const STRINGS_AND_BRACES = /"[^"\\]*(?:\\.[^"\\]*)*"(\s*:)?|[{}]/g;
const INTEGER = /^-?\d+$/;
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

type Reviver = (name: string, value: unknown, context: { source: string }) => unknown;

const strict: Reviver = (name, value, context) => {
  if (!name.isWellFormed() || (typeof value === 'string' && !value.isWellFormed())) throw new Error('lone surrogate');
  return typeof value === 'number' && INTEGER.test(context.source) ? BigInt(context.source) : value;
};

function rejectRepeatedNames(text: string): void {
  const open: Set<string>[] = [];
  for (const [token, colon] of text.matchAll(STRINGS_AND_BRACES)) {
    if (token === '{') open.push(new Set());
    else if (token === '}') open.pop();
    else if (colon !== undefined) {
      const name: string = JSON.parse(token.slice(0, -colon.length));
      const names = open[open.length - 1];
      if (names.has(name)) throw new Error('repeated name');
      names.add(name);
    }
  }
}

export function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseObject(source: string | Uint8Array): JsonObject {
  const text = typeof source === 'string' ? source : utf8.decode(source);
  const value: unknown = JSON.parse(text, strict as (name: string, value: unknown) => unknown);
  rejectRepeatedNames(text);
  if (!isObject(value)) throw new Error('not an object');
  return value;
}

export function decodeBase64url(text: string): Buffer {
  const bytes = Buffer.from(text, 'base64url');
  if (bytes.toString('base64url') !== text) throw new Error('not canonical base64url');
  return bytes;
}
