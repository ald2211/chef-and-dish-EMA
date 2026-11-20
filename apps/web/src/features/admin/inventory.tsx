import { useState, type FormEvent } from 'react';
import { useAuth } from '@clerk/react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { apiRequest, itemPageSchema, locationPageSchema, stockBalancePageSchema, stockMovementPageSchema, tripListSchema, type EventSummary } from '../../shared/api.js';

function requireToken(token: string | null): string {
  if (!token) throw new Error('Your session expired. Please sign in again.');
  return token;
}

function newKey(): string { return crypto.randomUUID(); }

function signedQuantity(value: number): string {
  return `${value > 0 ? '+' : ''}${value}`;
}

const adjustmentSchema = z.object({
  itemId: z.string().regex(/^[0-9a-fA-F]{24}$/),
  locationId: z.string().regex(/^[0-9a-fA-F]{24}$/),
  quantityDelta: z.number().int().safe().refine((value) => value !== 0, 'Quantity change cannot be zero.'),
  reason: z.string().trim().min(1).max(240)
}).strict();

const reconciliationSchema = z.object({
  lines: z.array(z.object({
    itemId: z.string().regex(/^[0-9a-fA-F]{24}$/),
    locationId: z.string().regex(/^[0-9a-fA-F]{24}$/),
    damagedQuantity: z.number().int().safe().nonnegative(),
    missingQuantity: z.number().int().safe().nonnegative()
  }).strict()).max(100)
}).strict();
const itemSchema = z.object({
  sku: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9_-]{0,39}$/),
  name: z.string().trim().min(1).max(160),
  unit: z.string().trim().min(1).max(40)
}).strict();
const locationSchema = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9_-]{0,31}$/),
  name: z.string().trim().min(1).max(120)
}).strict();
const reservationChangeSchema = z.object({
  itemId: z.string().regex(/^[0-9a-fA-F]{24}$/),
  locationId: z.string().regex(/^[0-9a-fA-F]{24}$/),
  quantity: z.number().int().safe().positive(),
  action: z.enum(['RESERVE', 'RELEASE']),
  reason: z.string().trim().min(1).max(240)
}).strict();

interface AllocationInput { damaged: string; missing: string }

export function AdminInventory({ events, initialEventId }: { events: EventSummary[]; initialEventId?: string }) {
  const { getToken } = useAuth();
  const queryClient = useQueryClient();
  const [itemId, setItemId] = useState('');
  const [locationId, setLocationId] = useState('');
  const [quantityDelta, setQuantityDelta] = useState('');
  const [reason, setReason] = useState('');
  const [adjustmentKey, setAdjustmentKey] = useState(newKey);
  const [adjustmentFeedback, setAdjustmentFeedback] = useState<{ error: boolean; text: string } | null>(null);
  const [eventId, setEventId] = useState(initialEventId ?? '');
  const [allocations, setAllocations] = useState<Record<string, AllocationInput>>({});
  const [reconciliationKey, setReconciliationKey] = useState(newKey);
  const [reconciliationFeedback, setReconciliationFeedback] = useState<{ error: boolean; text: string } | null>(null);
  const [newItem, setNewItem] = useState({ sku: '', name: '', unit: '' });
  const [itemFeedback, setItemFeedback] = useState<{ error: boolean; text: string } | null>(null);
  const [newLocation, setNewLocation] = useState({ code: '', name: '' });
  const [locationFeedback, setLocationFeedback] = useState<{ error: boolean; text: string } | null>(null);
  const [reservationInput, setReservationInput] = useState({ itemId: '', locationId: '', quantity: '', action: 'RESERVE' as 'RESERVE' | 'RELEASE', reason: '' });
  const [reservationKey, setReservationKey] = useState(newKey);
  const [reservationFeedback, setReservationFeedback] = useState<{ error: boolean; text: string } | null>(null);
  const [balanceLocationFilter, setBalanceLocationFilter] = useState('');
  const [balanceItemFilter, setBalanceItemFilter] = useState('');
  const [movementLocationFilter, setMovementLocationFilter] = useState('');
  const [movementItemFilter, setMovementItemFilter] = useState('');

  const itemsQuery = useInfiniteQuery({
    queryKey: ['inventory', 'items'], initialPageParam: 'first',
    queryFn: async ({ pageParam }) => {
      const params = new URLSearchParams({ limit: '100' });
      if (pageParam !== 'first') params.set('after', pageParam);
      return apiRequest(`/inventory/items?${params}`, requireToken(await getToken()), itemPageSchema);
    }, getNextPageParam: (page) => page.pagination.nextCursor ?? undefined
  });
  const locationsQuery = useInfiniteQuery({
    queryKey: ['inventory', 'locations'], initialPageParam: 'first',
    queryFn: async ({ pageParam }) => {
      const params = new URLSearchParams({ limit: '100' });
      if (pageParam !== 'first') params.set('after', pageParam);
      return apiRequest(`/inventory/locations?${params}`, requireToken(await getToken()), locationPageSchema);
    }, getNextPageParam: (page) => page.pagination.nextCursor ?? undefined
  });
  const balancesQuery = useInfiniteQuery({
    queryKey: ['inventory', 'balances', locationId], enabled: Boolean(locationId), initialPageParam: 'first',
    queryFn: async ({ pageParam }) => {
      const params = new URLSearchParams({ locationId, limit: '100' });
      if (pageParam !== 'first') params.set('after', pageParam);
      return apiRequest(`/inventory/balances?${params}`, requireToken(await getToken()), z.object({ data: z.array(z.object({ itemId: z.string(), locationId: z.string(), available: z.number(), reserved: z.number(), outOnEvent: z.number(), damaged: z.number(), missing: z.number() })), pagination: z.object({ nextCursor: z.string().nullable() }) }));
    }, getNextPageParam: (page) => page.pagination.nextCursor ?? undefined
  });
  const stockBalancesQuery = useInfiniteQuery({
    queryKey: ['inventory', 'balances', 'table', balanceLocationFilter, balanceItemFilter], enabled: Boolean(balanceLocationFilter), initialPageParam: 'first',
    queryFn: async ({ pageParam }) => {
      const params = new URLSearchParams({ locationId: balanceLocationFilter, limit: '100' });
      if (balanceItemFilter) params.set('itemId', balanceItemFilter);
      if (pageParam !== 'first') params.set('after', pageParam);
      return apiRequest(`/inventory/balances?${params}`, requireToken(await getToken()), stockBalancePageSchema);
    }, getNextPageParam: (page) => page.pagination.nextCursor ?? undefined
  });
  const movementsQuery = useInfiniteQuery({
    queryKey: ['inventory', 'movements', movementLocationFilter, movementItemFilter], enabled: Boolean(movementLocationFilter), initialPageParam: 'first',
    queryFn: async ({ pageParam }) => {
      const params = new URLSearchParams({ locationId: movementLocationFilter, limit: '100' });
      if (movementItemFilter) params.set('itemId', movementItemFilter);
      if (pageParam !== 'first') params.set('after', pageParam);
      return apiRequest(`/inventory/movements?${params}`, requireToken(await getToken()), stockMovementPageSchema);
    }, getNextPageParam: (page) => page.pagination.nextCursor ?? undefined
  });
  const outstandingQuery = useQuery({
    queryKey: ['inventory', 'outstanding', eventId], enabled: Boolean(eventId),
    queryFn: async () => apiRequest(`/inventory/events/${eventId}/outstanding`, requireToken(await getToken()), z.object({
      data: z.array(z.object({ itemId: z.string(), locationId: z.string(), quantity: z.number().int().positive() }))
    }))
  });
  const reservationsQuery = useInfiniteQuery({
    queryKey: ['inventory', 'reservations', eventId], enabled: Boolean(eventId), initialPageParam: 'first',
    queryFn: async ({ pageParam }) => {
      const params = new URLSearchParams({ limit: '100' });
      if (pageParam !== 'first') params.set('after', pageParam);
      return apiRequest(`/inventory/events/${eventId}/reservations?${params}`, requireToken(await getToken()), z.object({
        data: z.array(z.object({ itemId: z.string(), locationId: z.string(), quantity: z.number().int().positive() })),
        pagination: z.object({ nextCursor: z.string().nullable() })
      }));
    }, getNextPageParam: (page) => page.pagination.nextCursor ?? undefined
  });
  const tripsQuery = useQuery({
    queryKey: ['inventory', 'trips', eventId], enabled: Boolean(eventId),
    queryFn: async () => apiRequest(`/inventory/events/${eventId}/trips?limit=100`, requireToken(await getToken()), tripListSchema)
  });

  const createItemMutation = useMutation({
    mutationFn: async (body: z.infer<typeof itemSchema>) => apiRequest(
      '/inventory/items', requireToken(await getToken()), z.object({ data: itemPageSchema.shape.data.element }),
      { method: 'POST', body: JSON.stringify(body) }
    ),
    onSuccess: async () => {
      setNewItem({ sku: '', name: '', unit: '' });
      setItemFeedback({ error: false, text: 'Inventory item added.' });
      await queryClient.invalidateQueries({ queryKey: ['inventory', 'items'] });
    }
  });
  const createLocationMutation = useMutation({
    mutationFn: async (body: z.infer<typeof locationSchema>) => apiRequest(
      '/inventory/locations', requireToken(await getToken()), z.object({ data: locationPageSchema.shape.data.element }),
      { method: 'POST', body: JSON.stringify(body) }
    ),
    onSuccess: async () => {
      setNewLocation({ code: '', name: '' });
      setLocationFeedback({ error: false, text: 'Stock location added.' });
      await queryClient.invalidateQueries({ queryKey: ['inventory', 'locations'] });
    }
  });
  const reservationMutation = useMutation({
    mutationFn: async (body: z.infer<typeof reservationChangeSchema>) => apiRequest(
      `/inventory/events/${eventId}/reservations`, requireToken(await getToken()), z.object({ data: z.object({ id: z.string() }) }),
      { method: 'POST', headers: { 'Idempotency-Key': reservationKey }, body: JSON.stringify(body) }
    ),
    onSuccess: async () => {
      setReservationFeedback({ error: false, text: 'Event reservation updated.' });
      setReservationInput((current) => ({ ...current, quantity: '', reason: '' }));
      setReservationKey(newKey());
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['inventory', 'reservations', eventId] }),
        queryClient.invalidateQueries({ queryKey: ['inventory', 'balances'] }),
        queryClient.invalidateQueries({ queryKey: ['inventory', 'movements'] }),
        queryClient.invalidateQueries({ queryKey: ['reports', 'overview'] })
      ]);
    }
  });

  const adjustmentMutation = useMutation({
    mutationFn: async (body: z.infer<typeof adjustmentSchema>) => apiRequest(
      '/inventory/stock-adjustments', requireToken(await getToken()), z.object({ data: z.object({ id: z.string() }) }),
      { method: 'POST', headers: { 'Idempotency-Key': adjustmentKey }, body: JSON.stringify(body) }
    ),
    onSuccess: async () => {
      setAdjustmentFeedback({ error: false, text: 'Stock adjustment recorded.' });
      setQuantityDelta('');
      setReason('');
      setAdjustmentKey(newKey());
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['inventory', 'balances'] }),
        queryClient.invalidateQueries({ queryKey: ['inventory', 'movements'] }),
        queryClient.invalidateQueries({ queryKey: ['reports', 'overview'] })
      ]);
    }
  });


  const reconciliationMutation = useMutation({
    mutationFn: async (body: z.infer<typeof reconciliationSchema>) => apiRequest(
      `/inventory/events/${eventId}/reconciliation`, requireToken(await getToken()), z.object({ data: z.object({ id: z.string() }) }),
      { method: 'POST', headers: { 'Idempotency-Key': reconciliationKey }, body: JSON.stringify(body) }
    ),
    onSuccess: async () => {
      setReconciliationFeedback({ error: false, text: 'Event stock reconciliation finalized.' });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['reports', 'overview'] }),
        queryClient.invalidateQueries({ queryKey: ['reports', 'event-audit', eventId] }),
        queryClient.invalidateQueries({ queryKey: ['inventory', 'outstanding', eventId] }),
        queryClient.invalidateQueries({ queryKey: ['inventory', 'balances'] }),
        queryClient.invalidateQueries({ queryKey: ['inventory', 'movements'] })
      ]);
    }
  });

  const items = itemsQuery.data?.pages.flatMap((page) => page.data) ?? [];
  const locations = locationsQuery.data?.pages.flatMap((page) => page.data) ?? [];
  const balances = balancesQuery.data?.pages.flatMap((page) => page.data) ?? [];
  const itemNames = new Map(items.map((item) => [item.id, `${item.sku} · ${item.name}`]));
  const locationNames = new Map(locations.map((location) => [location.id, `${location.name} (${location.code})`]));

  const outstandingLines = outstandingQuery.data?.data ?? [];
  const reservedLines = reservationsQuery.data?.pages.flatMap((page) => page.data) ?? [];
  const stockBalanceRows = stockBalancesQuery.data?.pages.flatMap((page) => page.data) ?? [];
  const movementRows = movementsQuery.data?.pages.flatMap((page) => page.data) ?? [];
  const selectedEvent = events.find((event) => event.id === eventId);
  const driverReportedMissing = new Map<string, number>();
  for (const trip of tripsQuery.data?.data ?? []) {
    if (trip.operation !== 'UNLOAD') continue;
    for (const line of trip.lines) {
      const key = `${line.itemId}:${trip.locationId}`;
      driverReportedMissing.set(key, (driverReportedMissing.get(key) ?? 0) + line.missingQuantity);
    }
  }

  function updateAdjustment(action: () => void) {
    action();
    setAdjustmentKey(newKey());
    setAdjustmentFeedback(null);
  }

  function submitAdjustment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = adjustmentSchema.safeParse({ itemId, locationId, quantityDelta: Number(quantityDelta), reason });
    if (!parsed.success) {
      setAdjustmentFeedback({ error: true, text: parsed.error.issues[0]?.message ?? 'Check the adjustment details.' });
      return;
    }
    adjustmentMutation.mutate(parsed.data);
  }

  function submitItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = itemSchema.safeParse(newItem);
    if (!parsed.success) {
      setItemFeedback({ error: true, text: parsed.error.issues[0]?.message ?? 'Check the item details.' });
      return;
    }
    setItemFeedback(null);
    createItemMutation.mutate(parsed.data);
  }

  function submitLocation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = locationSchema.safeParse(newLocation);
    if (!parsed.success) {
      setLocationFeedback({ error: true, text: parsed.error.issues[0]?.message ?? 'Check the location details.' });
      return;
    }
    setLocationFeedback(null);
    createLocationMutation.mutate(parsed.data);
  }

  function submitReservation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = reservationChangeSchema.safeParse({ ...reservationInput, quantity: Number(reservationInput.quantity) });
    if (!parsed.success) {
      setReservationFeedback({ error: true, text: parsed.error.issues[0]?.message ?? 'Check the reservation details.' });
      return;
    }
    if (!eventId) {
      setReservationFeedback({ error: true, text: 'Choose an event before changing its reservations.' });
      return;
    }
    setReservationFeedback(null);
    reservationMutation.mutate(parsed.data);
  }

  function submitReconciliation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const lines = outstandingLines.map((line) => {
      const allocation = allocations[`${line.itemId}:${line.locationId}`] ?? { damaged: '', missing: '' };
      return { itemId: line.itemId, locationId: line.locationId, damagedQuantity: Number(allocation.damaged), missingQuantity: Number(allocation.missing) };
    });
    const parsed = reconciliationSchema.safeParse({ lines });
    if (!parsed.success || lines.some((line, index) => line.damagedQuantity + line.missingQuantity !== outstandingLines[index]?.quantity)) {
      setReconciliationFeedback({ error: true, text: 'Enter whole damaged and missing quantities that account for every outstanding unit.' });
      return;
    }
    reconciliationMutation.mutate(parsed.data);
  }

  return <>
    <div className="catalog-grid">
      <section className="panel">
        <div className="panel-heading"><div><p className="eyebrow">ITEM CATALOG</p><h2>Add inventory item</h2><p className="muted">Use a unique SKU and the unit used when counting stock.</p></div></div>
        <form className="catalog-form" onSubmit={submitItem}>
          <label>SKU<input value={newItem.sku} maxLength={40} onChange={(event) => { setNewItem({ ...newItem, sku: event.target.value }); setItemFeedback(null); }} placeholder="e.g. PLATE-DINNER" required /></label>
          <label>Item name<input value={newItem.name} maxLength={160} onChange={(event) => { setNewItem({ ...newItem, name: event.target.value }); setItemFeedback(null); }} placeholder="Dinner plate" required /></label>
          <label>Stock unit<input value={newItem.unit} maxLength={40} onChange={(event) => { setNewItem({ ...newItem, unit: event.target.value }); setItemFeedback(null); }} placeholder="piece, set, box..." required /></label>
          <button className="button" disabled={createItemMutation.isPending}>{createItemMutation.isPending ? 'Adding...' : 'Add item'}</button>
        </form>
        {(itemFeedback || createItemMutation.isError) && <p className={itemFeedback?.error || createItemMutation.isError ? 'error-message' : 'success-message'} role="status">{createItemMutation.isError ? createItemMutation.error.message : itemFeedback?.text}</p>}
        <div className="catalog-list"><h3>Items ({items.length}{itemsQuery.hasNextPage ? '+' : ''})</h3>{items.map((item) => <div className="catalog-row" key={item.id}><strong>{item.sku}</strong><span>{item.name}</span><small>{item.unit}</small></div>)}{itemsQuery.hasNextPage && <button className="text-button" type="button" disabled={itemsQuery.isFetchingNextPage} onClick={() => void itemsQuery.fetchNextPage()}>Load more items</button>}</div>
      </section>
      <section className="panel">
        <div className="panel-heading"><div><p className="eyebrow">STOCK LOCATIONS</p><h2>Add stock location</h2><p className="muted">Create named places where equipment is stored.</p></div></div>
        <form className="catalog-form" onSubmit={submitLocation}>
          <label>Location code<input value={newLocation.code} maxLength={32} onChange={(event) => { setNewLocation({ ...newLocation, code: event.target.value }); setLocationFeedback(null); }} placeholder="e.g. MAIN-WH" required /></label>
          <label>Location name<input value={newLocation.name} maxLength={120} onChange={(event) => { setNewLocation({ ...newLocation, name: event.target.value }); setLocationFeedback(null); }} placeholder="Main warehouse" required /></label>
          <button className="button" disabled={createLocationMutation.isPending}>{createLocationMutation.isPending ? 'Adding...' : 'Add location'}</button>
        </form>
        {(locationFeedback || createLocationMutation.isError) && <p className={locationFeedback?.error || createLocationMutation.isError ? 'error-message' : 'success-message'} role="status">{createLocationMutation.isError ? createLocationMutation.error.message : locationFeedback?.text}</p>}
        <div className="catalog-list"><h3>Locations ({locations.length}{locationsQuery.hasNextPage ? '+' : ''})</h3>{locations.map((location) => <div className="catalog-row" key={location.id}><strong>{location.code}</strong><span>{location.name}</span></div>)}{locationsQuery.hasNextPage && <button className="text-button" type="button" disabled={locationsQuery.isFetchingNextPage} onClick={() => void locationsQuery.fetchNextPage()}>Load more locations</button>}</div>
      </section>
    </div>
    <section className="panel">
      <div className="panel-heading"><div><p className="eyebrow">INVENTORY CONTROL</p><h2>Adjust available stock</h2><p className="muted">Record a signed whole-unit change with a reason. Existing movement history stays immutable.</p></div></div>
      <form className="form-grid inventory-form" onSubmit={submitAdjustment}>
        <label>Stock location<select value={locationId} onChange={(event) => updateAdjustment(() => setLocationId(event.target.value))} required><option value="">Choose a location</option>{locations.map((location) => <option key={location.id} value={location.id}>{location.name} ({location.code})</option>)}</select></label>
        <label>Item<select value={itemId} onChange={(event) => updateAdjustment(() => setItemId(event.target.value))} required><option value="">Choose an item</option>{items.map((item) => <option key={item.id} value={item.id}>{item.sku} · {item.name}</option>)}</select></label>
        <label>Quantity change<input type="number" step="1" value={quantityDelta} onChange={(event) => updateAdjustment(() => setQuantityDelta(event.target.value))} placeholder="e.g. 12 or -2" required /></label>
        <label>Reason<input value={reason} maxLength={240} onChange={(event) => updateAdjustment(() => setReason(event.target.value))} placeholder="Purchase, count correction..." required /></label>
        {itemId && locationId && <p className="inventory-balance">Current available: <strong>{balances.find((balance) => balance.itemId === itemId)?.available ?? (balancesQuery.isPending ? 'Loading...' : balancesQuery.hasNextPage ? 'Load more balances' : 0)}</strong> {items.find((item) => item.id === itemId)?.unit ?? 'units'}</p>}
        <div className="inventory-actions"><button className="button" disabled={adjustmentMutation.isPending}>{adjustmentMutation.isPending ? 'Recording...' : 'Record adjustment'}</button>
          {itemsQuery.hasNextPage && <button className="text-button" type="button" onClick={() => void itemsQuery.fetchNextPage()}>Load more items</button>}
          {locationsQuery.hasNextPage && <button className="text-button" type="button" onClick={() => void locationsQuery.fetchNextPage()}>Load more locations</button>}
          {balancesQuery.hasNextPage && <button className="text-button" type="button" onClick={() => void balancesQuery.fetchNextPage()}>Load more stock balances</button>}
        </div>
      </form>
      {(adjustmentFeedback || adjustmentMutation.isError) && <p className={adjustmentFeedback?.error || adjustmentMutation.isError ? 'error-message' : 'success-message'} role="status">{adjustmentMutation.isError ? adjustmentMutation.error.message : adjustmentFeedback?.text}</p>}
      {(itemsQuery.isError || locationsQuery.isError || balancesQuery.isError) && <p className="error-message">{itemsQuery.error?.message ?? locationsQuery.error?.message ?? balancesQuery.error?.message}</p>}
    </section>

    <section className="panel">
      <div className="panel-heading"><div><p className="eyebrow">CURRENT STOCK</p><h2>Balances by location</h2><p className="muted">See available, reserved, dispatched, damaged, and missing quantities.</p></div></div>
      <div className="inventory-filters">
        <label>Stock location<select value={balanceLocationFilter} onChange={(event) => setBalanceLocationFilter(event.target.value)}><option value="">Choose a location</option>{locations.map((location) => <option key={location.id} value={location.id}>{location.name} ({location.code})</option>)}</select></label>
        <label>Item filter<select value={balanceItemFilter} onChange={(event) => setBalanceItemFilter(event.target.value)}><option value="">All items</option>{items.map((item) => <option key={item.id} value={item.id}>{item.sku} · {item.name}</option>)}</select></label>
      </div>
      {!balanceLocationFilter && <p className="muted inventory-empty">Choose a location to view its stock balances.</p>}
      {stockBalancesQuery.isPending && balanceLocationFilter && <p className="muted inventory-empty">Loading stock balances...</p>}
      {stockBalancesQuery.isError && <p className="error-message">{stockBalancesQuery.error.message}</p>}
      {balanceLocationFilter && stockBalancesQuery.data && stockBalanceRows.length === 0 && <p className="muted inventory-empty">No stock balance records match this filter.</p>}
      {stockBalanceRows.length > 0 && <div className="inventory-table-wrap"><table className="inventory-table">
        <thead><tr><th>Item</th><th>Available</th><th>Reserved</th><th>Out on event</th><th>Damaged</th><th>Missing</th></tr></thead>
        <tbody>{stockBalanceRows.map((balance) => <tr key={`${balance.itemId}:${balance.locationId}`}>
          <th scope="row">{itemNames.get(balance.itemId) ?? balance.itemId}</th><td>{balance.available}</td><td>{balance.reserved}</td><td>{balance.outOnEvent}</td><td>{balance.damaged}</td><td>{balance.missing}</td>
        </tr>)}</tbody>
      </table></div>}
      {stockBalancesQuery.hasNextPage && <button className="text-button" type="button" disabled={stockBalancesQuery.isFetchingNextPage} onClick={() => void stockBalancesQuery.fetchNextPage()}>{stockBalancesQuery.isFetchingNextPage ? 'Loading...' : 'Load more balances'}</button>}
    </section>

    <section className="panel">
      <div className="panel-heading"><div><p className="eyebrow">IMMUTABLE HISTORY</p><h2>Stock movements</h2><p className="muted">Review adjustments, reservations, dispatches, returns, and event closeouts.</p></div></div>
      <div className="inventory-filters">
        <label>Stock location<select value={movementLocationFilter} onChange={(event) => setMovementLocationFilter(event.target.value)}><option value="">Choose a location</option>{locations.map((location) => <option key={location.id} value={location.id}>{location.name} ({location.code})</option>)}</select></label>
        <label>Item filter<select value={movementItemFilter} onChange={(event) => setMovementItemFilter(event.target.value)}><option value="">All items</option>{items.map((item) => <option key={item.id} value={item.id}>{item.sku} · {item.name}</option>)}</select></label>
      </div>
      {!movementLocationFilter && <p className="muted inventory-empty">Choose a location to view its movement history.</p>}
      {movementsQuery.isPending && movementLocationFilter && <p className="muted inventory-empty">Loading movement history...</p>}
      {movementsQuery.isError && <p className="error-message">{movementsQuery.error.message}</p>}
      {movementLocationFilter && movementsQuery.data && movementRows.length === 0 && <p className="muted inventory-empty">No stock movements match this filter.</p>}
      {movementRows.length > 0 && <div className="movement-list">{movementRows.map((movement) => {
        const changes = [
          movement.quantityDelta !== 0 ? `Available ${signedQuantity(movement.quantityDelta)}` : '',
          movement.reservedDelta ? `Reserved ${signedQuantity(movement.reservedDelta)}` : '',
          movement.outOnEventDelta ? `Out on event ${signedQuantity(movement.outOnEventDelta)}` : '',
          movement.damagedDelta ? `Damaged ${signedQuantity(movement.damagedDelta)}` : '',
          movement.missingDelta ? `Missing ${signedQuantity(movement.missingDelta)}` : ''
        ].filter(Boolean);
        return <article className="movement-row" key={movement.id}>
          <div className="movement-heading"><strong>{movement.operation.replace('_', ' ')}</strong><time dateTime={movement.createdAt}>{new Date(movement.createdAt).toLocaleString()}</time></div>
          <p>{itemNames.get(movement.itemId) ?? movement.itemId} <span>·</span> {locationNames.get(movement.locationId) ?? movement.locationId}</p>
          <p className="movement-changes">{changes.join(' · ') || 'No stock bucket change recorded'}</p>
          <p className="movement-reason">{movement.reason}</p>
          <small>Recorded by {movement.actorClerkUserId}{movement.eventId ? ` · Event ${events.find((entry) => entry.id === movement.eventId)?.name ?? movement.eventId}` : ''}</small>
        </article>;
      })}</div>}
      {movementsQuery.hasNextPage && <button className="text-button" type="button" disabled={movementsQuery.isFetchingNextPage} onClick={() => void movementsQuery.fetchNextPage()}>{movementsQuery.isFetchingNextPage ? 'Loading...' : 'Load more movements'}</button>}
    </section>

    <section className="panel">
      <div className="panel-heading"><div><p className="eyebrow">EVENT STOCK PLANNING</p><h2>Reserve stock before dispatch</h2><p className="muted">Reservations reduce available stock. LOAD trips consume reserved units; release unused quantities before closing the event.</p></div>
        <label className="event-picker">Event<select value={eventId} disabled={reservationMutation.isPending || reconciliationMutation.isPending} onChange={(event) => { setEventId(event.target.value); setAllocations({}); setReconciliationKey(newKey()); setReservationKey(newKey()); setReservationFeedback(null); setReconciliationFeedback(null); }}><option value="">Choose an event</option>{events.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}</select></label>
      </div>
      {eventId && <form className="form-grid inventory-form" onSubmit={submitReservation}>
        <label>Action<select value={reservationInput.action} disabled={reservationMutation.isPending} onChange={(event) => { setReservationInput({ ...reservationInput, action: event.target.value as 'RESERVE' | 'RELEASE' }); setReservationKey(newKey()); setReservationFeedback(null); }}><option value="RESERVE">Reserve for event</option><option value="RELEASE">Release to available</option></select></label>
        <label>Stock location<select value={reservationInput.locationId} disabled={reservationMutation.isPending} onChange={(event) => { setReservationInput({ ...reservationInput, locationId: event.target.value }); setReservationKey(newKey()); setReservationFeedback(null); }} required><option value="">Choose a location</option>{locations.map((location) => <option key={location.id} value={location.id}>{location.name} ({location.code})</option>)}</select></label>
        <label>Item<select value={reservationInput.itemId} disabled={reservationMutation.isPending} onChange={(event) => { setReservationInput({ ...reservationInput, itemId: event.target.value }); setReservationKey(newKey()); setReservationFeedback(null); }} required><option value="">Choose an item</option>{items.map((item) => <option key={item.id} value={item.id}>{item.sku} · {item.name}</option>)}</select></label>
        <label>Whole units<input type="number" min="1" step="1" value={reservationInput.quantity} disabled={reservationMutation.isPending} onChange={(event) => { setReservationInput({ ...reservationInput, quantity: event.target.value }); setReservationKey(newKey()); setReservationFeedback(null); }} required /></label>
        <label>Reason<input value={reservationInput.reason} maxLength={240} disabled={reservationMutation.isPending} onChange={(event) => { setReservationInput({ ...reservationInput, reason: event.target.value }); setReservationKey(newKey()); setReservationFeedback(null); }} placeholder="Event preparation" required /></label>
        <button className="button" disabled={reservationMutation.isPending || !items.length || !locations.length}>{reservationMutation.isPending ? 'Updating...' : reservationInput.action === 'RESERVE' ? 'Reserve stock' : 'Release stock'}</button>
      </form>}
      {(reservationFeedback || reservationMutation.isError) && <p className={reservationFeedback?.error || reservationMutation.isError ? 'error-message' : 'success-message'} role="status">{reservationMutation.isError ? reservationMutation.error.message : reservationFeedback?.text}</p>}
      {eventId && reservationsQuery.isError && <p className="error-message">{reservationsQuery.error.message}</p>}
      {eventId && reservationsQuery.data && reservedLines.length === 0 && <p className="muted reconciliation-empty">No stock is currently reserved for this event.</p>}
      {reservedLines.length > 0 && <div className="reservation-list"><h3>Reserved quantities</h3>{reservedLines.map((line) => <div className="catalog-row" key={`${line.itemId}:${line.locationId}`}><strong>{itemNames.get(line.itemId) ?? line.itemId}</strong><span>{locationNames.get(line.locationId) ?? line.locationId}</span><small>{line.quantity} units reserved</small></div>)}{reservationsQuery.hasNextPage && <button className="text-button" type="button" disabled={reservationsQuery.isFetchingNextPage} onClick={() => void reservationsQuery.fetchNextPage()}>Load more reservations</button>}</div>}
    </section>

    <section className="panel">
      <div className="panel-heading"><div><p className="eyebrow">EVENT CLOSEOUT</p><h2>Reconcile outstanding stock</h2><p className="muted">Allocate every remaining unit as damaged or confirmed missing.</p></div>
        <label className="event-picker">Event<select value={eventId} disabled={reconciliationMutation.isPending} onChange={(event) => { setEventId(event.target.value); setAllocations({}); setReconciliationKey(newKey()); setReconciliationFeedback(null); }}><option value="">Choose an event</option>{events.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}</select></label>
      </div>
      {selectedEvent && <div className="reconciliation-toolbar"><span className="muted">Current quantities are read directly from event stock balances.</span></div>}
      {eventId && tripsQuery.isError && <p className="error-message">Driver reports could not be loaded: {tripsQuery.error.message}</p>}
      {outstandingQuery.isPending && selectedEvent && <p className="muted">Loading current outstanding stock...</p>}
      {outstandingQuery.isError && <p className="error-message">{outstandingQuery.error.message}</p>}
      {selectedEvent && outstandingQuery.data && outstandingLines.length === 0 && <p className="muted reconciliation-empty">No stock remains outstanding. You can finalize this event with an empty allocation.</p>}
      {selectedEvent && outstandingQuery.data && outstandingLines.length > 0 && <form className="reconciliation-form" onSubmit={submitReconciliation}>
        <div className="reconciliation-table-head"><span>Item / location</span><span>Outstanding</span><span>Damaged</span><span>Missing</span></div>
        {outstandingLines.map((line) => {
          const key = `${line.itemId}:${line.locationId}`;
          const reportedMissing = driverReportedMissing.get(key) ?? 0;
          const allocation = allocations[key] ?? { damaged: '', missing: String(reportedMissing) };
          return <div className="reconciliation-row" key={key}><div><strong>{itemNames.get(line.itemId) ?? line.itemId}</strong><small>{locationNames.get(line.locationId) ?? line.locationId}</small>{reportedMissing > 0 && <small className="reported-missing-note">Driver reported {reportedMissing} missing · review and confirm</small>}</div><span>{line.quantity}</span>
            <label className="sr-only" htmlFor={`damaged-${key}`}>Damaged quantity</label><input id={`damaged-${key}`} type="number" min="0" step="1" value={allocation.damaged} disabled={reconciliationMutation.isPending} onChange={(event) => { setAllocations((current) => ({ ...current, [key]: { ...allocation, damaged: event.target.value } })); setReconciliationKey(newKey()); setReconciliationFeedback(null); }} required />
            <label className="sr-only" htmlFor={`missing-${key}`}>Missing quantity</label><input id={`missing-${key}`} type="number" min="0" step="1" value={allocation.missing} disabled={reconciliationMutation.isPending} onChange={(event) => { setAllocations((current) => ({ ...current, [key]: { ...allocation, missing: event.target.value } })); setReconciliationKey(newKey()); setReconciliationFeedback(null); }} required />
          </div>;
        })}
        {reconciliationFeedback && <p className={reconciliationFeedback.error ? 'error-message' : 'success-message'} role="status">{reconciliationFeedback.text}</p>}
        {reconciliationMutation.isError && <p className="error-message" role="status">{reconciliationMutation.error.message}</p>}
        <button className="button" type="submit" disabled={reconciliationMutation.isPending || tripsQuery.isPending || tripsQuery.isError}>{reconciliationMutation.isPending ? 'Finalizing...' : tripsQuery.isPending ? 'Loading driver reports...' : tripsQuery.isError ? 'Driver reports unavailable' : 'Finalize reconciliation'}</button>
      </form>}
      {selectedEvent && outstandingQuery.data && outstandingLines.length === 0 && <form onSubmit={submitReconciliation} className="empty-reconciliation"><button className="button" type="submit" disabled={reconciliationMutation.isPending}>{reconciliationMutation.isPending ? 'Finalizing...' : 'Finalize empty reconciliation'}</button></form>}
    </section>
  </>;
}
