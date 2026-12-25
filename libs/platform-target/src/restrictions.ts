import { isObject } from './json.ts';

export type Matcher = { equals?: string[]; prefix?: string[] };
export type Rule = { [dimension: string]: Matcher };

export function isIdentity(value: unknown): value is string {
  return typeof value === 'string' && /^[\x21-\x7e]{1,128}$/.test(value);
}

function isValueList(value: unknown): boolean {
  return Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === 'string' && item !== '');
}

function isMatcher(value: unknown): value is Matcher {
  if (!isObject(value)) return false;
  const members = Object.entries(value);
  return members.length > 0 && members.every(([name, list]) => (name === 'equals' || name === 'prefix') && isValueList(list));
}

function isRule(value: unknown): value is Rule {
  if (!isObject(value)) return false;
  const members = Object.entries(value);
  return members.length > 0 && members.every(([dimension, matcher]) => isIdentity(dimension) && isMatcher(matcher));
}

export function isRestriction(value: unknown): value is Rule[] {
  return Array.isArray(value) && value.length > 0 && value.every(isRule);
}

export function dimensionsOf(rules: Rule[]): string[] {
  return [...new Set(rules.flatMap((rule) => Object.keys(rule)))];
}

function matches(value: string, { equals = [], prefix = [] }: Matcher): boolean {
  return equals.includes(value) || prefix.some((start) => value.startsWith(start));
}

export function passes(rules: Rule[], object: Readonly<Record<string, string>>): boolean {
  return rules.some((rule) =>
    Object.entries(rule).every(([dimension, matcher]) => {
      const value = Object.hasOwn(object, dimension) ? object[dimension] : '';
      return matches(value, matcher);
    }),
  );
}
