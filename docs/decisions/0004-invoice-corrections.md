# Invoice draft edits and issued-invoice credits

## Decision

Admins may update an invoice while it is a draft. The customer stays attached to the draft; event selection, lines, discounts, and tax can be changed. The server recalculates all stored totals. Once issued, invoice lines and total remain unchanged.

Admins may issue a credit note against an issued invoice only up to its current unpaid due amount. Credits do not change recorded payments or the issued invoice snapshot. The credit reduces the invoice's remaining due. Credit notes require a reason and use a yearly `CN-YYYY-000001` sequence.

Credit-note entries are immutable and idempotent. Each note, the invoice's credited balance, and its number are committed atomically. Paid amounts cannot be credited in this phase; refunds and customer credit balances are not represented.

## Rationale

Drafts need corrections before they become financial documents. After issue, preserving the original snapshot and using a separate credit-note record maintains an auditable trail. Limiting credits to unpaid due avoids representing a refund or customer credit that the current payment model cannot track.
