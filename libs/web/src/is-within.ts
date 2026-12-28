export function isWithin(url: string, link: string): boolean {
  const path = url.split(/[?#;]/)[0] ?? '';
  return path === link || path.startsWith(`${link}/`);
}
