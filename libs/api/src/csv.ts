export function splitCsv(text: string, skip: number, maxRows: number): { records: { fields: string[]; row: number }[]; broken?: number } {
  const bare = /[^",\r\n]*/y;
  const separator = /,|\r?\n|$/y;
  const records: { fields: string[]; row: number }[] = [];
  let fields: string[] = [];
  let row = 1;
  let at = 0;
  while ((at < text.length || fields.length) && records.length <= maxRows + 1) {
    let end: number | undefined;
    if (text[at] === '"') end = afterQuote(text, at);
    else {
      bare.lastIndex = at;
      bare.test(text);
      end = bare.lastIndex;
    }
    if (end === undefined) return { records, broken: row };
    separator.lastIndex = end;
    const next = separator.exec(text);
    if (!next) return { records, broken: row };
    const value = text.slice(at, end);
    fields.push(value.startsWith('"') ? value.slice(1, -1).replaceAll('""', '"') : value);
    at = separator.lastIndex;
    if (next[0] === ',') continue;
    const blank = fields.length === 1 && fields[0] === '';
    if (row === skip + 1 || (row > skip && !blank)) records.push({ fields, row });
    fields = [];
    row += 1;
  }
  return { records };
}

function afterQuote(text: string, opening: number): number | undefined {
  let at = opening + 1;
  for (;;) {
    const quote = text.indexOf('"', at);
    if (quote < 0) return undefined;
    if (text[quote + 1] !== '"') return quote + 1;
    at = quote + 2;
  }
}
