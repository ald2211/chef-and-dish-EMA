# Driver loads consume available stock

**Superseded by [0003](0003-event-stock-reservations.md):** new loads use admin allocations and a shared driver checklist. The decision below describes legacy load records.

The event stock reservation step is no longer required. When a driver records a LOAD, the stock transaction checks the selected location's available quantity, decreases `available`, increases `outOnEvent`, updates event outstanding stock, and writes the trip and movement history atomically.

Event details are the admin workspace for event-specific stock operations. Overview shows loaded, returned, damaged, reported missing, confirmed missing, and outstanding quantities per item. Driver activity shows trip history. Reconciliation remains an explicit admin closeout that confirms final damaged and missing quantities.

Existing reservations created under the previous flow remain supported for compatibility. Unused reservations are automatically released to available stock during reconciliation and recorded in the movement history. The old reservation API remains available temporarily; the application UI no longer asks admins to reserve stock.
