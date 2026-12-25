const everywhere: readonly [RegExp, string][] = [
  [
    /(?:url\(|@import|[\s/"'](?:src|href|srcset|poster|data)\s*=)\s*["']?\s*(?:https?:|[/\\]{2})/i,
    'loads from another origin',
  ],
];

const inPages: readonly [RegExp, string][] = [
  [/<base[\s/>]/i, 'has a base element'],
  [/(?:[\s/"']src|<link[^>]*[\s/"']href)\s*=\s*["']?(?![\s"'/]|[a-z]+:)/i, 'loads by a relative address'],
  [/[\s/"']on[a-z]+\s*=/i, 'has an inline event handler'],
  [/javascript:/i, 'has a script address'],
  [/<style[\s/>]/i, 'has an inline style element'],
  [/[\s/"']style\s*=/i, 'has an inline style attribute'],
  [/<script(?![^>]*\ssrc=)[^>]*>/i, 'has an inline script'],
];

export function problemsIn(name: string, text: string): string[] {
  const rules = /\.(html|svg)$/.test(name) ? [...everywhere, ...inPages] : everywhere;
  const problems = rules.filter(([pattern]) => pattern.test(text)).map(([, problem]) => `${name} ${problem}`);
  if (name === 'index.html' && !/ ngcspnonce="__CSP_NONCE__"/i.test(text)) problems.push(`${name} has no nonce placeholder`);
  return problems;
}
