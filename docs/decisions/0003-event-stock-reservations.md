# Event stock reservations

**Current:** event allocations restore reservation-backed loading after the direct-load workflow in [0006](0006-driver-loads-consume-available-stock.md). Each event has one shared checklist for assigned drivers.

## Decision

Admins reserve whole-unit quantities for an event before dispatch. A reservation is scoped to an event, item, and stock location. Reserving moves units from `available` to `reserved`.

LOAD trips may consume only quantities reserved for that event, item, and location. Loading moves those units from `reserved` to `outOnEvent`. Admins may release unused reserved quantities back to `available` before event closeout.

Reconciliation releases unused allocations automatically. Reservation changes, balance changes, and immutable stock movements are committed atomically and require idempotency keys.

The checklist reports the remaining and cumulatively loaded quantities. A saved load decreases the remaining allocation and increases the loaded count in the transaction. Corrections restore or consume the relevant allocation as needed. Historical direct loads retain their original stock source.

## Rationale

Holding equipment for upcoming events prevents another event from consuming the same stock. Requiring reservation-backed LOAD keeps planned allocation and actual dispatch consistent while allowing unused quantities to be returned to general availability.
