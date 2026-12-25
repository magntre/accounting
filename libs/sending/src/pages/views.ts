import { html, Html, type Part } from './html.ts';

export type Look = { app: string; style: string; nonce: string };

export type Provider = { name: string; label: string };

export type Listed = { ref: string; name: string };

export type List = { title: string; column: string; missing: string; rows: readonly Listed[]; more: boolean };

function document({ app, style, nonce }: Look, title: string, body: Part): string {
  return html`<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} - ${app}</title>
<style nonce="${nonce}">${new Html(style)}</style>
<body>${body}</body>
</html>
`.text;
}

const refusals: Record<string, string> = {
  not_linked: 'This account is not linked to a user. Ask your operator for a link code.',
  link_refused: 'That link code is not valid. Ask your operator for a new one.',
  user_disabled: 'This user is disabled.',
  provider_unavailable: 'The sign-in provider cannot be reached. Try again later.',
  too_many_requests: 'Too many attempts. Wait a minute and try again.',
};

export function signInPage(look: Look, providers: readonly Provider[], error?: string): string {
  const refusal = error && (Object.hasOwn(refusals, error) ? refusals[error] : 'Signing in did not work. Try again.');
  return document(
    look,
    'Sign in',
    html`<main class="narrow sheet">
<h1>${look.app}</h1>
${refusal && html`<p role="alert">${refusal}</p>`}
${providers.length === 0 && html`<p>No sign-in provider is set up.</p>`}
<form method="post" action="/auth/signin">
<label>Link code, the first time only<input name="code" autocomplete="off" maxlength="64"></label>
${providers.map(({ name, label }) => html`<p><button class="go" name="provider" value="${name}">Sign in with ${label}</button></p>`)}
</form>
</main>`,
  );
}

export function listPage(look: Look, { title, column, missing, rows, more }: List): string {
  return document(
    look,
    title,
    html`<main class="sheet">
<h1>${title}</h1>
${
  rows.length === 0
    ? html`<p>Nobody yet. Payroll adds them.</p>`
    : html`<table class="rows">
<thead><tr><th>Name</th><th>Reference</th><th>${column}</th></tr></thead>
<tbody>${rows.map(({ ref, name }) => html`<tr><td class="details">${name}</td><td>${ref}</td><td class="day">${missing}</td></tr>`)}</tbody>
</table>`
}
${more && html`<p class="muted">Only the first ${rows.length} are shown.</p>`}
<form method="post" action="/signout"><button class="quiet">Sign out</button></form>
</main>`,
  );
}
