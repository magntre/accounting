const value = /^[A-Za-z0-9_-]+$/;

export function askedPage(asked: unknown, pages: readonly string[]): string | undefined {
  if (typeof asked !== 'string' || asked.length > 200) return undefined;
  const given = asked.split('/');
  const known = pages.some((page) => {
    const wanted = page.split('/');
    return (
      wanted.length === given.length &&
      wanted.every((part, at) => (part.startsWith(':') ? value.test(given[at]!) : part === given[at]))
    );
  });
  return known ? asked : undefined;
}
