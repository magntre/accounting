import { judgeHistoryMapping, only, text, type Mapping } from '../history/mapping.ts';
import { refused, type Refused } from '../refusal.ts';

export type CompareMapping = { file: Mapping; retained?: string; unrealised?: string; together: string[][]; entries?: Mapping };

const names = ['skip', 'code', 'name', 'amount', 'debit', 'credit', 'total', 'ignore', 'accounts', 'together', 'retained', 'unrealised', 'left', 'entries'];
const columns = ['skip', 'account', 'amount', 'debit', 'credit', 'date', 'description', 'reference', 'total', 'ignore'];

export function judgeCompareMapping(written: string): CompareMapping | Refused {
  const bad = (message: string) => refused({ code: 'bad_mapping', message });
  let given: unknown;
  try {
    given = JSON.parse(written);
  } catch {
    return bad('the mapping is not JSON');
  }
  if (!only(given, names)) return bad(`the mapping is an object with ${names.join(', ')}`);
  const { code, name, together = [], retained, unrealised, accounts = {}, left = [], entries, ...rest } = given;
  if (!text(code)) return bad('code is the column that holds the account code');
  if (name !== undefined && !text(name)) return bad('name is a column');
  if (retained !== undefined && !text(retained)) return bad('retained is the code of the account of retained earnings');
  if (unrealised !== undefined && !text(unrealised)) return bad('unrealised is the code of the account of unrealised exchange');
  if (!Array.isArray(left) || !left.every(text)) return bad('left is a list of codes of their file with no account here');
  const grouped = Array.isArray(together) && together.every((group) => Array.isArray(group) && group.length > 1 && group.every(text));
  const codes = grouped ? (together as string[][]).flat() : [];
  if (!grouped || new Set(codes).size !== codes.length) {
    return bad('together is a list of lists of two or more codes, a code in one list only');
  }
  const file = judgeHistoryMapping(JSON.stringify({ ...rest, account: code, accounts }), 'tb');
  if ('refused' in file) return file;
  if (name !== undefined) file.description = [name];
  const found = { file, retained, unrealised, together: together as string[][] };
  if (entries === undefined) return found;
  if (!only(entries, columns)) return bad(`entries is an object with ${columns.join(', ')}`);
  const month = judgeHistoryMapping(JSON.stringify({ ...entries, accounts }), 'gl');
  return 'refused' in month ? month : { ...found, entries: month };
}
