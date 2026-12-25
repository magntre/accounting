# 0010. Payroll's users and what each may do

Status: accepted, 2026-12-26

## Context

Payroll access is its own permission: an accounting user has none by default.
Payroll signs its own users in (ADR 0005) and keeps them in its own database
(ADR 0008). An employer may have one person doing everything.

## Decision

- A user is an `owner` or a `clerk`, set when the user is added.
- Code checks a permission, never a role: enter, approve, see sensitive leave,
  see pay. A further role, such as one that only reads, is a new list of them.
- A clerk sees names, hours and leave, and enters them. A clerk sees no pay
  rate, tax code, amount or reason for sensitive leave.
- An owner also approves, sees pay and sees sensitive leave. Family violence
  leave is entered by an owner. Of such an absence a clerk sees only that it is
  leave for an owner to sort out.
- Whoever entered a record does not approve it while another linked, enabled
  user who may approve it exists, looked at when the approval is made. When none
  does, they approve it themselves, and the approval records that.
- A wrong record is corrected by a new one that replaces it, approved again.

## Consequences

- Changing a user's role means disabling the user and adding another.
- With two owners, neither approves their own entries. When one is away for
  long, the operator disables them or takes their link off.
