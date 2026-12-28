# Browser tests

`./dev e2e` runs `apps/web-e2e` in Docker. Arguments go to Playwright, for example `./dev e2e --project phone-light`.
No browser runs on the host. CI runs them in the `browser` and `image` checks.

Tests of behaviour run once, at laptop width in light. `tests/screens.spec.ts` loads each page once and checks it there:
axe and nothing wider than the window at 1280 px in light and dark, and at 800 px and 390 px in light, with one failure that
names every look that has an accessibility or width fault. `tests/app.spec.ts` also
runs as a phone, because the menu wraps there. In CI the run prints what each step of the image builds took.

On a pull request `ci/browser.sh` first compares the checkout with `main`. When every changed path is one that
`apps/web-e2e/unseen.sh` lists, the check passes without running them. On `main`, and whenever the comparison fails,
they run. A new folder runs them until it is listed; list one only if neither image nor test reads it.

The fixtures prove themselves against a few planted pages. `tests/app.spec.ts` drives the app: the image from
`apps/accounting/Dockerfile` with a database made for the run. `tests/payroll.spec.ts` drives payroll's pages: the image
from `apps/payroll-nz/Dockerfile`, with its own database, one invented employee loaded by
`apps/web-e2e/payroll-people.sh` and the same test provider.

`./dev e2e` runs both. In CI the `browser` check runs accounting's (`E2E_ONLY=accounting`) and the `image` check runs
payroll's (`E2E_ONLY=payroll`), so that neither makes the other wait.

## Signing in

The stack runs the test sign-in provider of `libs/signin/test` at `https://provider:8443`. It asks nothing
and signs in its one invented user, whom `apps/web-e2e/seed.sql`, and `payroll-user.sql` for payroll, link to a user
named Robin Vale. A spec
signs in by opening `/signin` and using the button, as `tests/signin.spec.ts` does; no one-time code is needed. Such a
spec says `test.use({ signsIn: true })`, which lets the page reach the provider and lets through the browser's report of
the 401 that `/api/session` answers before there is a session or after signing out. A 401 while signed in still fails
the test. Specs that answer `/api/session` in the browser instead prove nothing about signing in.

## What fails a test

A console error, an uncaught error, a content policy violation or a request to another origin. Only the tests of this
watch, in `fixtures.spec.ts`, may expect one: they name it in `expectedProblems`, and then fail if it does not happen. A
spec does not name `fetch` either, so that none replaces it in the page. What a screen does with a refused request is
tested in a unit test.

`accessibilityFaults` checks a page against the WCAG 2.0 to 2.2 A and AA rules of axe, run in the page itself, which is
far quicker than axe's default of finishing in a second page. A page with a frame of another origin would need that default. It finds only part of what
makes a page hard to use, so a screen's test also checks that its important values are visible.

Specs are `tests/**/*.spec.ts` and take `test` from `tests/fixtures.ts`. Nothing under `tests/` may skip a test, soften an
assertion or leave part of a page out of an accessibility check. `./dev nx test web-e2e` looks for both.

After a press that moves the focus or loads something, wait for where the focus lands, or for something that was not
there before, and only then press or type again: an address or a heading can be true before the page has moved the focus.
The same holds for an event a test sends by hand, such as `beforeprint`: wait for what the event acts on, since a
heading can be true before the page has read the rest.

## Pictures

Each run takes pictures of a few pages, on light and dark at 1280 px and on light at 800 px and 390 px, and leaves them
in `test-results/shots/`. Look at them after changing a screen. Nothing compares them yet. CI takes none of these and records
no trace, because it keeps no files from a run: repeat a failure with `./dev e2e` to get them.

## What is kept

Failing tests leave traces and pictures, and the service log. Before any of it reaches `test-results/`, every file,
zip archives unpacked, is searched for the run's secrets, which is the server's key. A file that holds it, or cannot be
searched, is dropped and the run fails. The search does not see text inside pictures or what Playwright prints to the
console. It does not look for what a sign-in uses: the test provider's client secret is published in this repository, and
a session cookie the server made during the run dies with the run's volumes.

The network of the stack is internal, so a test cannot reach a real system.

## The image and the certificate

The browsers come from Playwright's own image, pinned by digest in `apps/web-e2e/Dockerfile`. Its packages are only
those of Playwright and axe, copied from an `npm ci` stage written exactly as the app image's, so Docker runs it once.
A spec that needs another package adds a `COPY` for it, and a unit test names one that is missing. To update the image, change the
tag, the digest and `@playwright/test` together. A test checks that the tag matches the package; the digest is checked by
whoever reviews the change.

Each checkout builds its own image, `accounting-web-e2e:<number>`, so that two worktrees do not run each other's tests.
Its images and the applications' are labelled `accounting.e2e.checkout` with the checkout's path, and after its build a run
removes the untagged ones with that label, unless a container still uses one. Remove the rest with `docker image rm` when the checkout
goes: `docker image ls --filter label=accounting.e2e.checkout=<path>` lists them.

Each run makes a new server certificate. Chromium is told to accept that one public key
(`--ignore-certificate-errors-spki-list`) and checks every other certificate as usual.

## Pictures of the guide

`./dev pictures` writes pictures for the [guide](../guide/README.md) to
`docs/guide/pictures/`. It opens the real pages on invented figures, from
`apps/web-e2e/pictures/data.ts`. Run it when a screen
changes, and look at what changed before committing. It is not a required check.
