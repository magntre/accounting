export const noncePlaceholder = '__CSP_NONCE__';

const reserved = /^\/(api|auth|healthz|\.well-known)(\/|$)/i;
const limited = /^\/(api|healthz)(\/|$)/i;
const starting = /^\/(api\/signin|auth)(\/|$)/i;
const callback = /^\/auth\/callback\/?$/i;
const hashed = /-(?=[a-z0-9_-]{0,7}[A-Z])[A-Za-z0-9_-]{8}\.[a-z0-9]+$/;
const encodings = [
  { name: 'br', suffix: '.br' },
  { name: 'gzip', suffix: '.gz' },
] as const;
const types: Record<string, string> = {
  js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  svg: 'image/svg+xml',
  txt: 'text/plain; charset=utf-8',
};

export function hostAllowed(host: string | undefined, origin: URL): boolean {
  const given = host?.toLowerCase();
  return given === origin.host || (!origin.port && given === `${origin.host}:443`);
}

export type Request = { method: string; host?: string; origin?: string; contentType?: string };

export type Refusal = 'wrong_host' | 'wrong_origin' | 'unsupported_media_type';

export function refusal(request: Request, origin: URL, mediaTypes: readonly string[]): Refusal | undefined {
  if (!hostAllowed(request.host, origin)) return 'wrong_host';
  if (reads(request.method)) return undefined;
  if (request.origin !== origin.origin) return 'wrong_origin';
  const type = request.contentType?.split(';')[0]!.trim().toLowerCase() ?? '';
  return mediaTypes.includes(type) ? undefined : 'unsupported_media_type';
}

const formTypes = ['application/x-www-form-urlencoded', 'multipart/form-data'];

export const postsForms = (mediaTypes: readonly string[]) => mediaTypes.some((type) => formTypes.includes(type));

const escaped: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };

export function onward(location: string): string {
  const to = location.replace(/[&<>"]/g, (character) => escaped[character]!);
  return `<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=${to}"><title>One moment</title><a href="${to}">Continue</a>`;
}

export function securityHeaders(nonce: string, forms = false, framesFiles = false): Record<string, string> {
  return {
    'Strict-Transport-Security': 'max-age=31536000',
    'Content-Security-Policy': [
      "default-src 'none'",
      "script-src 'self'",
      `style-src 'self' 'nonce-${nonce}'`,
      "img-src 'self' data:",
      "font-src 'self'",
      "connect-src 'self'",
      ...(framesFiles ? ['frame-src blob:'] : []),
      "form-action 'self'",
      "frame-ancestors 'none'",
      "base-uri 'none'",
    ].join('; '),
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': forms ? 'same-origin' : 'no-referrer',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), geolocation=(), microphone=(), payment=(), usb=()',
    'Cache-Control': 'no-store',
  };
}

export const compressedType = (path: string) => types[path.slice(path.lastIndexOf('.') + 1)];

export const withoutEncoding = (path: string) => path.replace(/\.(br|gz)$/, '');

export function encodingFor(accepted: string, has: (suffix: string) => boolean) {
  const asked = accepted
    .toLowerCase()
    .split(',')
    .map((part) => part.split(';').map((word) => word.trim()))
    .filter(([, ...weights]) => !weights.some((weight) => /^q=0(\.0*)?$/.test(weight)))
    .map(([name]) => name);
  return encodings.find(({ name, suffix }) => asked.includes(name) && has(suffix));
}

export function assetCaching(path: string): string {
  if (/(^|\/)index\.html$/i.test(path)) return 'no-store';
  return hashed.test(path) ? 'public, max-age=31536000, immutable' : 'no-cache';
}

export const isLimited = (path: string) => limited.test(path);
export const isIndex = (path: string) => path.toLowerCase() === '/index.html';
export const isPage = (method: string, path: string) => reads(method) && !reserved.test(path);
const reads = (method: string) => method === 'GET' || method === 'HEAD';
export const isCallback = (path: string) => callback.test(path);
export const startsSignIn = (method: string, path: string) => !reads(method) && starting.test(path);
