# Worker ledger policy

Retired on 2026-12-01. This decision documents the rules used for historical records.

- Earnings are entered by an administrator as a specific amount per event; no hourly or fixed-rate calculation is assumed.
- Worker ledger amounts use INR paise, matching invoice currency.
- Deductions start pending and require an explicit administrator approval or rejection ledger entry.
- Advances and worker payments cannot exceed the current payable balance. Ledger entries are immutable and idempotent.
