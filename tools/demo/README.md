# A demo of accounting on your own computer

An invented New Zealand joinery business with about a year of books, to click
through. Every person, address, number and amount is made up. The dates follow
the day you make it.

It runs the bundle in `deploy/` as its own Docker Compose project, reachable
from this computer only, on ports 8743 and 9743.

You need Docker, git, `lsof` and a few gigabytes of free disk.

| Command | What it does |
|---|---|
| `tools/demo/demo start` | builds and starts it, and fills the books the first time |
| `tools/demo/demo stop` | stops it and keeps the books |
| `tools/demo/demo update` | pulls the newest `main` and starts that; needs a clean `main` |
| `tools/demo/demo reset` | asks, then throws the books away and makes them again |
| `tools/demo/demo remove` | asks, then removes the demo from this computer |

Open <https://localhost:8743> and choose **Demo sign-in, no password**. The
certificate is the demo's own, so the browser warns once for each of the two
ports.

## Never use this for real books

The sign-in lets in whoever can reach it, without a password. It comes from the
test provider in `libs/signin/test`, which the released image does not hold; the
demo mounts it from your checkout. Its files are in `~/.magntre-demo`.

## What to try

- Code the bank lines still waiting.
- Decide the held bank line and the held invoices.
- Look at the GST return that is due, and record it as filed.
- Open the reports, and follow a figure down to its entries.
