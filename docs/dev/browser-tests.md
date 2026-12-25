# Browser tests

`./dev e2e` runs `apps/web-e2e` in Docker. Arguments go to Playwright, for example `./dev e2e --project phone-light`.
No browser runs on the host. CI runs them in the `browser` check.

The fixtures prove themselves against a few planted pages. `tests/app.spec.ts` drives the app: the image from
`apps/accounting/Dockerfile` with a database made for the run. There is no sign-in yet, so the specs answer
`/api/session` in the browser with an invented user, and nothing about signing in is proven.

## What fails a test

A console error, an uncaught error, a content policy violation or a request to another origin. A test that expects one
names it in `expectedProblems`, and then fails if it does not happen.

`accessibilityFaults` checks a page against the WCAG 2.0 to 2.2 A and AA rules of axe. It finds only part of what
makes a page hard to use, so a screen's test also checks that its important values are visible.

Specs are `tests/**/*.spec.ts` and take `test` from `tests/fixtures.ts`. Nothing under `tests/` may skip a test, soften an
assertion or leave part of a page out of an accessibility check. `./dev nx test web-e2e` looks for both.

## Pictures

Each run takes pictures of a few pages, on light and dark at 1280 px and on light at 800 px and 390 px, and leaves them
in `test-results/shots/`. Look at them after changing a screen. Nothing compares them yet.

## What is kept

Failing tests leave traces and pictures, and the service log. Before any of it reaches `test-results/`, every file,
zip archives unpacked, is searched for the run's secrets, which today is the server's key; a test that signs in adds what it
uses. A file that holds one, or cannot be searched, is dropped and the run
fails. The search does not see text inside pictures, what Playwright prints to the console, or a session cookie the server
made during the run; such a cookie dies with the run's volumes.

The network of the stack is internal, so a test cannot reach a real system.

## The image and the certificate

The browsers come from Playwright's own image, pinned by digest in `apps/web-e2e/Dockerfile`. To update it, change the
tag, the digest and `@playwright/test` together. A test checks that the tag matches the package; the digest is checked by
whoever reviews the change.

The test image takes its packages from the same install step as the app image, so `npm ci` runs once for both while the
first lines of the two Dockerfiles are the same. A new package that the tests import is added to the
`COPY --from=deps` lines, with its own dependencies. Tests check the matching lines and the imported packages.

Each checkout builds its own image, `accounting-web-e2e:<number>`, so that two worktrees do not run each other's tests.
Remove it with `docker image rm` when the checkout goes.

Each run makes a new server certificate. Chromium is told to accept that one public key
(`--ignore-certificate-errors-spki-list`) and checks every other certificate as usual.
