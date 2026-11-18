import { useState, type FormEvent } from 'react';
import { useAuth } from '@clerk/react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { apiRequest, itemPageSchema, locationPageSchema, type EventSummary } from '../../shared/api.js';

function requireToken(token: string | null): string {
  if (!token) throw new Error('Your session expired. Please sign in again.');
  return token;
}

function newKey(): string { return crypto.randomUUID(); }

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

interface AllocationInput { damaged: string; missing: string }

export function AdminInventory({ events }: { events: EventSummary[] }) {
  const { getToken } = useAuth();
  const queryClient = useQueryClient();
  const [itemId, setItemId] = useState('');
  const [locationId, setLocationId] = useState('');
  const [quantityDelta, setQuantityDelta] = useState('');
  const [reason, setReason] = useState('');
  const [adjustmentKey, setAdjustmentKey] = useState(newKey);
  const [adjustmentFeedback, setAdjustmentFeedback] = useState<{ error: boolean; text: string } | null>(null);
  const [eventId, setEventId] = useState('');
  const [allocations, setAllocations] = useState<Record<string, AllocationInput>>({});
  const [reconciliationKey, setReconciliationKey] = useState(newKey);
  const [reconciliationFeedback, setReconciliationFeedback] = useState<{ error: boolean; text: string } | null>(null);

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
  const outstandingQuery = useQuery({
    queryKey: ['inventory', 'outstanding', eventId], enabled: Boolean(eventId),
    queryFn: async () => apiRequest(`/inventory/events/${eventId}/outstanding`, requireToken(await getToken()), z.object({
      data: z.array(z.object({ itemId: z.string(), locationId: z.string(), quantity: z.number().int().positive() }))
    }))
  });

  const adjustmentMutation = useMutation({
    mutationFn: async (body: z.infer<typeof adjustmentSchema>) => apiRequest(
      '/inventory/stock-adjustments', requireToken(await getToken()), z.object({ data: z.object({ id: z.string() }) }),
      { method: 'POST', headers: { 'Idempotency-Key': adjustmentKey }, body: JSON.stringify(body) }
    ),
    onSuccess: async () => {
      setAdjustmentFeedback({ error: false, text: 'Stock adjustment recorded.' });
      setAdjustmentKey(newKey());
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['inventory', 'balances'] }),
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
        queryClient.invalidateQueries({ queryKey: ['inventory', 'outstanding', eventId] })
      ]);
    }
  });

  const items = itemsQuery.data?.pages.flatMap((page) => page.data) ?? [];
  const locations = locationsQuery.data?.pages.flatMap((page) => page.data) ?? [];
  const balances = balancesQuery.data?.pages.flatMap((page) => page.data) ?? [];
  const itemNames = new Map(items.map((item) => [item.id, `${item.sku} · ${item.name}`]));
  const locationNames = new Map(locations.map((location) => [location.id, `${location.name} (${location.code})`]));

  const outstandingLines = outstandingQuery.data?.data ?? [];
  const selectedEvent = events.find((event) => event.id === eventId);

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
    <section className="panel">
      <div className="panel-heading"><div><p className="eyebrow">INVENTORY CONTROL</p><h2>Adjust available stock</h2><p className="muted">Record a signed whole-unit change with a reason. Existing movement history stays immutable.</p></div></div>
      <form className="form-grid inventory-form" onSubmit={submitAdjustment}>
        <label>Stock location<select value={locationId} onChange={(event) => updateAdjustment(() => setLocationId(event.target.value))} required><option value="">Choose a location</option>{locations.map((location) => <option key={location.id} value={location.id}>{location.name} ({location.code})</option>)}</select></label>
        <label>Item<select value={itemId} onChange={(event) => updateAdjustment(() => setItemId(event.target.value))} required><option value="">Choose an item</option>{items.map((item) => <option key={item.id} value={item.id}>{item.sku} · {item.name}</option>)}</select></label>
        <label>Quantity change<input type="number" step="1" value={quantityDelta} onChange={(event) => updateAdjustment(() => setQuantityDelta(event.target.value))} placeholder="e.g. 12 or -2" required /></label>
        <label>Reason<input value={reason} maxLength={240} onChange={(event) => updateAdjustment(() => setReason(event.target.value))} placeholder="Purchase, count correction..." required /></label>
        {itemId && locationId && <p className="inventory-balance">Current available: <strong>{balances.find((balance) => balance.itemId === itemId)?.available ?? (balancesQuery.isPending ? 'Loading...' : balancesQuery.hasNextPage ? 'Load more balances' : 0)}</strong> units</p>}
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
      <div className="panel-heading"><div><p className="eyebrow">EVENT CLOSEOUT</p><h2>Reconcile outstanding stock</h2><p className="muted">Allocate every remaining unit as damaged or confirmed missing.</p></div>
        <label className="event-picker">Event<select value={eventId} disabled={reconciliationMutation.isPending} onChange={(event) => { setEventId(event.target.value); setAllocations({}); setReconciliationKey(newKey()); setReconciliationFeedback(null); }}><option value="">Choose an event</option>{events.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}</select></label>
      </div>
      {selectedEvent && <div className="reconciliation-toolbar"><span className="muted">Current quantities are read directly from event stock balances.</span></div>}
      {outstandingQuery.isPending && selectedEvent && <p className="muted">Loading current outstanding stock...</p>}
      {outstandingQuery.isError && <p className="error-message">{outstandingQuery.error.message}</p>}
      {selectedEvent && outstandingQuery.data && outstandingLines.length === 0 && <p className="muted reconciliation-empty">No stock remains outstanding. You can finalize this event with an empty allocation.</p>}
      {selectedEvent && outstandingQuery.data && outstandingLines.length > 0 && <form className="reconciliation-form" onSubmit={submitReconciliation}>
        <div className="reconciliation-table-head"><span>Item / location</span><span>Outstanding</span><span>Damaged</span><span>Missing</span></div>
        {outstandingLines.map((line) => {
          const key = `${line.itemId}:${line.locationId}`;
          const allocation = allocations[key] ?? { damaged: '', missing: '' };
          return <div className="reconciliation-row" key={key}><div><strong>{itemNames.get(line.itemId) ?? line.itemId}</strong><small>{locationNames.get(line.locationId) ?? line.locationId}</small></div><span>{line.quantity}</span>
            <label className="sr-only" htmlFor={`damaged-${key}`}>Damaged quantity</label><input id={`damaged-${key}`} type="number" min="0" step="1" value={allocation.damaged} disabled={reconciliationMutation.isPending} onChange={(event) => { setAllocations((current) => ({ ...current, [key]: { ...allocation, damaged: event.target.value } })); setReconciliationKey(newKey()); setReconciliationFeedback(null); }} required />
            <label className="sr-only" htmlFor={`missing-${key}`}>Missing quantity</label><input id={`missing-${key}`} type="number" min="0" step="1" value={allocation.missing} disabled={reconciliationMutation.isPending} onChange={(event) => { setAllocations((current) => ({ ...current, [key]: { ...allocation, missing: event.target.value } })); setReconciliationKey(newKey()); setReconciliationFeedback(null); }} required />
          </div>;
        })}
        {reconciliationFeedback && <p className={reconciliationFeedback.error ? 'error-message' : 'success-message'} role="status">{reconciliationFeedback.text}</p>}
        {reconciliationMutation.isError && <p className="error-message" role="status">{reconciliationMutation.error.message}</p>}
        <button className="button" type="submit" disabled={reconciliationMutation.isPending}>{reconciliationMutation.isPending ? 'Finalizing...' : 'Finalize reconciliation'}</button>
      </form>}
      {selectedEvent && outstandingQuery.data && outstandingLines.length === 0 && <form onSubmit={submitReconciliation} className="empty-reconciliation"><button className="button" type="submit" disabled={reconciliationMutation.isPending}>{reconciliationMutation.isPending ? 'Finalizing...' : 'Finalize empty reconciliation'}</button></form>}
    </section>
  </>;
}
