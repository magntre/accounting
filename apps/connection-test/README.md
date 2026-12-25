# Connection test

Shows that Node can do what accounting needs from the platform: TLS 1.3 with
MLKEM1024 and ML-DSA-87 only, a token minted by a real core, and a call to a
real ledger with it.

```sh
./apps/connection-test/run.sh
```

It needs Docker, Git, and clones of `core` and `ledger` beside this repository.
It builds both from their local `main` (`CORE_REF`, `LEDGER_REF`, `CORE_REPO`
and `LEDGER_REPO` choose others), makes throwaway certificates and a database,
and removes them afterwards. The first run takes several minutes, so it is run by hand and not in CI.

`proto/` holds copies of the definitions in `core` and `ledger`, cut down to
what the test calls.

## What it checks

- A client with these settings accepts an ML-DSA-87 chain, and refuses a
  classical or smaller group, a hybrid group, another cipher suite, a classical
  or ML-DSA-65 server key, and a classical authority above an ML-DSA-87 leaf.
- A gRPC server behind a TLS listener with these settings serves calls and
  refuses a classical group.
- A token minted with a secret verifies with `node:crypto` against the core's
  published keys.
- `CreateLedger` with that token returns the same ledger when repeated, and is
  refused without a token.

## What it found

- **Node cannot sign in to the core with a client certificate.** The core asks
  for one naming ML-DSA-87 in `signature_algorithms`, but its
  `signature_algorithms_cert` extension lists only classical schemes, so Node's
  TLS library sends no certificate and the core refuses the call. For now
  accounting can authenticate only with a secret, whose tokens live at most 60 seconds, and
  cannot be granted the scopes the core reserves for certificates, such as
  `ledger.lock`.
- **Checking the server's own key is not enough.** Without its own walk of the
  chain, a client accepts an ML-DSA-87 server key certified by a classical
  authority it trusts. `src/tls.ts` checks every certificate in the chain.
- **A server must ask for MLKEM1024.** It is not among the default groups.

Not covered: the NestJS gRPC transport itself, the browser side, and a mint
with a certificate.
