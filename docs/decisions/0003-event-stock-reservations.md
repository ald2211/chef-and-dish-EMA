# Event stock reservations

**Superseded by [0006](0006-driver-loads-consume-available-stock.md):** this reservation-first workflow is retained only for compatibility with existing records. New driver loads consume available stock directly.

## Decision

Admins reserve whole-unit quantities for an event before dispatch. A reservation is scoped to an event, item, and stock location. Reserving moves units from `available` to `reserved`.

LOAD trips may consume only quantities reserved for that event, item, and location. Loading moves those units from `reserved` to `outOnEvent`. Admins may release unused reserved quantities back to `available` before event closeout.

Event reconciliation is blocked while any reserved quantity remains. Reservation changes, balance changes, and immutable stock movements are committed atomically and require idempotency keys.

## Rationale

Holding equipment for upcoming events prevents another event from consuming the same stock. Requiring reservation-backed LOAD keeps planned allocation and actual dispatch consistent while allowing unused quantities to be returned to general availability.
