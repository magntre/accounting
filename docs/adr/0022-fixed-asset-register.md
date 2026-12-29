# 0022. A fixed asset register of accounting's own

Status: accepted, 2026-12-29

## Context

Tax depreciation and Investment Boost are worked out asset by asset. The ledger
holds balances per account and knows nothing of an asset's cost, dates or rate.

## Decision

- Accounting keeps the register in its own database. The ledger is not changed.
- An asset is never edited or removed from the database. A correction is a
  removal mark and a new row.
- The rate is typed by the person. No rate table is shipped.
- The register posts no journals. A later step may propose them for a person to
  post. It books nothing, so neither closed days nor a year marked final stops
  a change to it.
- The tax rules of the register are a country's own.

## Consequences

The register and the asset accounts can differ. A later step shows the
difference. Accounting does not correct it by itself.
