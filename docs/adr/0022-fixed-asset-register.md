# 0022. A fixed asset register of accounting's own

Status: accepted, 2026-12-29, amended 2026-12-29

## Context

Tax depreciation and Investment Boost are worked out asset by asset. The ledger
holds balances per account and knows nothing of an asset's cost, dates or rate.

## Decision

- Accounting keeps the register in its own database. The ledger is not changed.
- An asset is never edited or removed from the database. A correction is a
  removal mark and a new row.
- The rate is typed by the person. No rate table is shipped.
- A change to the register books nothing, so neither closed days nor a year
  marked final stops one.
- A year's depreciation is one journal that a person confirms, under the rules
  of any journal. The register keeps what each asset's year came to and the
  journal that booked it. A year is booked once; undoing the journal frees it once
  the ledger has taken the undo. An asset with a booked year is not removed, and
  the business share of a booked year is not changed, nor is an earlier year's
  set to or from 0%, which would change the booked figures.
- The tax rules of the register are a country's own.

## Consequences

The register and the asset accounts can differ. A later step shows the
difference. Accounting does not correct it by itself.
