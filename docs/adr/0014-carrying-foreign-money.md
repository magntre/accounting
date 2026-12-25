# 0014. Carrying money in another currency

Status: accepted with the plan for EUR and USD, 2026-12-26

## Context

A bank or clearing account in another currency is worth something in the home
currency, and money leaving it gives up part of that value
([0007](0007-exchange-rates.md) says how one amount is converted).

## Decision

- Each movement of such an account is kept with its amount and its home value,
  is only ever added, and their sum is the value the account carries. A posting
  has one movement for each account and currency.
- Money in adds its own value. Money out gives up the weighted average, and all
  that is carried when the balance is emptied. A line found late is valued at the
  average up to its date, and nothing booked is computed again.
- A bank account does not go below zero. A clearing account may, because a payout
  can arrive before the payments it holds: the excess is valued at the payout's
  rate, and what is left when the balance returns to zero is a gain or loss,
  taken from that movement's home value in the same posting.
- A clearing account takes its role only before anything is booked to it.

## Consequences

First in, first out is not supported. Nothing is revalued at a period end.
