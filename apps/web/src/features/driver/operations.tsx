import { useState } from 'react';
import { useAuth } from '@clerk/react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { apiRequest, eventStockLinesSchema, eventsResponseSchema, itemPageSchema, locationPageSchema, stockBalancePageSchema, tripListSchema, tripResponseSchema } from '../../shared/api.js';

function requireToken(token: string | null): string {
  if (!token) throw new Error('Your session expired. Please sign in again.');
  return token;
}

function newIdempotencyKey(): string { return crypto.randomUUID(); }

const eventStockRefreshMs = 15_000;

const tripRequestSchema = z.object({
  eventId: z.string().regex(/^[0-9a-fA-F]{24}$/),
  locationId: z.string().regex(/^[0-9a-fA-F]{24}$/),
  returnLocationId: z.string().regex(/^[0-9a-fA-F]{24}$/).optional(),
  lines: z.array(z.object({
    itemId: z.string().regex(/^[0-9a-fA-F]{24}$/),
    quantity: z.number().int().safe().nonnegative(),
    damagedQuantity: z.number().int().safe().nonnegative().optional(),
    missingQuantity: z.number().int().safe().nonnegative().optional()
  }).strict()).min(1).max(100).superRefine((lines, context) => {
    const seen = new Set<string>();
    lines.forEach((line, index) => {
      if (seen.has(line.itemId)) context.addIssue({ code: 'custom', path: [index, 'itemId'], message: 'Select each item only once per trip.' });
      seen.add(line.itemId);
      if ((line.quantity + (line.damagedQuantity ?? 0) + (line.missingQuantity ?? 0)) < 1) context.addIssue({ code: 'custom', path: [index], message: 'Enter a returned, damaged, or missing quantity.' });
    });
  })
}).strict();

interface TripLineForm { rowId: string; itemId: string; quantity: string; damagedQuantity: string; missingQuantity: string; }
function blankLine(): TripLineForm { return { rowId: crypto.randomUUID(), itemId: '', quantity: '1', damagedQuantity: '0', missingQuantity: '0' }; }

export function DriverOperations() {
  const { getToken, userId } = useAuth();
  const queryClient = useQueryClient();
  const [eventId, setEventId] = useState('');
  const [locationId, setLocationId] = useState('');
  const [returnLocationId, setReturnLocationId] = useState('');
  const [operation, setOperation] = useState<'LOAD' | 'UNLOAD'>('LOAD');
  const [lines, setLines] = useState<TripLineForm[]>([blankLine()]);
  const [idempotencyKey, setIdempotencyKey] = useState(newIdempotencyKey);
  const [feedback, setFeedback] = useState<{ kind: 'error' | 'success'; message: string } | null>(null);
  const [correctionTripId, setCorrectionTripId] = useState<string | null>(null);
  const [correctionReason, setCorrectionReason] = useState('');

  const eventsQuery = useQuery({ queryKey: ['events'], queryFn: async () => apiRequest('/events', requireToken(await getToken()), eventsResponseSchema) });
  const events = eventsQuery.data?.data ?? [];
  const selectedEvent = events.find((event) => event.id === eventId);
  const stockRefreshInterval = selectedEvent?.status === 'ACTIVE' ? eventStockRefreshMs : false;
  const itemsQuery = useInfiniteQuery({
    queryKey: ['inventory', 'items'], initialPageParam: 'first',
    queryFn: async ({ pageParam }) => { const params = new URLSearchParams({ limit: '100' }); if (pageParam !== 'first') params.set('after', pageParam); return apiRequest(`/inventory/items?${params}`, requireToken(await getToken()), itemPageSchema); },
    getNextPageParam: (lastPage) => lastPage.pagination.nextCursor ?? undefined
  });
  const locationsQuery = useInfiniteQuery({
    queryKey: ['inventory', 'locations'], initialPageParam: 'first',
    queryFn: async ({ pageParam }) => { const params = new URLSearchParams({ limit: '100' }); if (pageParam !== 'first') params.set('after', pageParam); return apiRequest(`/inventory/locations?${params}`, requireToken(await getToken()), locationPageSchema); },
    getNextPageParam: (lastPage) => lastPage.pagination.nextCursor ?? undefined
  });
  const loadBalancesQuery = useInfiniteQuery({
    queryKey: ['inventory', 'balances', 'driver-load', eventId, locationId], enabled: Boolean(locationId) && operation === 'LOAD', initialPageParam: 'first',
    refetchInterval: stockRefreshInterval,
    queryFn: async ({ pageParam }) => {
      const params = new URLSearchParams({ locationId, limit: '100' });
      if (pageParam !== 'first') params.set('after', pageParam);
      return apiRequest(`/inventory/events/${eventId}/available-stock?${params}`, requireToken(await getToken()), stockBalancePageSchema);
    }, getNextPageParam: (page) => page.pagination.nextCursor ?? undefined
  });
  const outstandingQuery = useQuery({
    queryKey: ['inventory', 'outstanding', eventId], enabled: Boolean(eventId),
    refetchInterval: stockRefreshInterval,
    queryFn: async () => apiRequest(`/inventory/events/${eventId}/outstanding`, requireToken(await getToken()), eventStockLinesSchema)
  });
  const tripsQuery = useQuery({
    queryKey: ['inventory', 'trips', eventId], enabled: Boolean(eventId),
    refetchInterval: stockRefreshInterval,
    queryFn: async () => apiRequest(`/inventory/events/${eventId}/trips?limit=100`, requireToken(await getToken()), tripListSchema)
  });
  const tripMutation = useMutation({
    mutationFn: async (input: { body: z.infer<typeof tripRequestSchema>; correctionTripId: string | null; reason: string; operation: 'LOAD' | 'UNLOAD' }) => apiRequest(
      input.correctionTripId ? `/inventory/trips/${input.correctionTripId}/corrections` : `/inventory/${input.operation.toLowerCase()}-trips`, requireToken(await getToken()), tripResponseSchema,
      { method: 'POST', headers: { 'Idempotency-Key': idempotencyKey }, body: JSON.stringify(input.correctionTripId ? { reason: input.reason, lines: input.body.lines } : input.body) }
    )
  });

  const items = itemsQuery.data?.pages.flatMap((page) => page.data) ?? [];
  const locations = locationsQuery.data?.pages.flatMap((page) => page.data) ?? [];
  const stockRows = operation === 'LOAD'
    ? (loadBalancesQuery.data?.pages.flatMap((page) => page.data) ?? []).map((balance) => ({ itemId: balance.itemId, locationId: balance.locationId, quantity: balance.available }))
    : outstandingQuery.data?.data ?? [];
  const tripPage = tripsQuery.data?.data ?? [];
  const itemById = new Map(items.map((item) => [item.id, item]));
  const locationNames = new Map(locations.map((location) => [location.id, location.name]));
  const locationOptions = locations.map((location) => <option key={location.id} value={location.id}>{location.name} ({location.code})</option>);
  const correctionTrip = tripPage.find((trip) => trip.id === correctionTripId);
  const returnWarehouse = correctionTrip ? (correctionTrip.returnLocationId ?? correctionTrip.locationId) : (returnLocationId || locationId);
  const itemCapacity = new Map(stockRows.filter((row) => row.locationId === locationId).map((row) => [row.itemId, row.quantity]));

  function changeForm(action: () => void) { action(); setIdempotencyKey(newIdempotencyKey()); setFeedback(null); }
  function submitTrip(formEvent: React.FormEvent<HTMLFormElement>) {
    formEvent.preventDefault();
    if (selectedEvent?.status !== 'ACTIVE') { setFeedback({ kind: 'error', message: 'Loading and unloading are available only while the event is active.' }); return; }
    const parsedLines = lines.map((line) => operation === 'LOAD'
      ? { itemId: line.itemId, quantity: Number(line.quantity) }
      : { itemId: line.itemId, quantity: Number(line.quantity), damagedQuantity: Number(line.damagedQuantity), missingQuantity: Number(line.missingQuantity) });
    const parsed = tripRequestSchema.safeParse({ eventId, locationId, lines: parsedLines, ...(operation === 'UNLOAD' ? { returnLocationId: returnWarehouse } : {}) });
    if (!parsed.success) { setFeedback({ kind: 'error', message: parsed.error.issues[0]?.message ?? 'Check the trip details.' }); return; }
    if (correctionTripId && !correctionReason.trim()) { setFeedback({ kind: 'error', message: 'Enter why this trip needs correction.' }); return; }
    for (const line of parsed.data.lines) {
      const needed = line.quantity + (line.damagedQuantity ?? 0) + (line.missingQuantity ?? 0);
      const originalCorrectionLine = correctionTrip?.lines.find((oldLine) => oldLine.itemId === line.itemId);
      const restoredByCorrection = originalCorrectionLine ? originalCorrectionLine.quantity + (operation === 'UNLOAD' ? originalCorrectionLine.damagedQuantity : 0) : 0;
      if (needed > (itemCapacity.get(line.itemId) ?? 0) + restoredByCorrection) {
        setFeedback({ kind: 'error', message: `${itemById.get(line.itemId)?.name ?? 'This item'} exceeds the ${operation === 'LOAD' ? 'available' : 'outstanding'} quantity at this location.` }); return;
      }
    }
    tripMutation.mutate({ body: parsed.data, correctionTripId, reason: correctionReason.trim(), operation }, {
      onSuccess: async (result) => {
        const damageCount = result.data.lines.reduce((sum, line) => sum + line.damagedQuantity, 0);
        const missingCount = result.data.lines.reduce((sum, line) => sum + line.missingQuantity, 0);
        setFeedback({ kind: 'success', message: `${result.data.operation} trip recorded. ${damageCount ? `${damageCount} damaged. ` : ''}${missingCount ? `${missingCount} reported missing; admin will confirm during reconciliation.` : ''}` });
        setLines([blankLine()]); setIdempotencyKey(newIdempotencyKey());
        setReturnLocationId(''); setCorrectionTripId(null); setCorrectionReason('');
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ['inventory', 'balances'] }),
          queryClient.invalidateQueries({ queryKey: ['inventory', 'movements'] }),
          queryClient.invalidateQueries({ queryKey: ['inventory', 'outstanding', eventId] }),
          queryClient.invalidateQueries({ queryKey: ['inventory', 'trips', eventId] }),
          queryClient.invalidateQueries({ queryKey: ['reports', 'event-audit', eventId] })
        ]);
      }, onError: (error) => setFeedback({ kind: 'error', message: error.message })
    });
  }
  function updateLine(rowId: string, field: keyof Omit<TripLineForm, 'rowId'>, value: string) {
    changeForm(() => setLines((current) => current.map((line) => line.rowId === rowId ? { ...line, [field]: value } : line)));
  }
  const totals = new Map<string, { loaded: number; returned: number; damaged: number; missing: number }>();
  const correctedTripIds = new Set(tripPage.flatMap((trip) => trip.correctsTripId ? [trip.correctsTripId] : []));
  for (const trip of tripPage.filter((entry) => !correctedTripIds.has(entry.id))) for (const line of trip.lines) {
    const total = totals.get(line.itemId) ?? { loaded: 0, returned: 0, damaged: 0, missing: 0 };
    if (trip.operation === 'LOAD') total.loaded += line.quantity;
    else { total.returned += line.quantity; total.damaged += line.damagedQuantity; total.missing += line.missingQuantity; }
    totals.set(line.itemId, total);
  }

  if (!eventId) return <div className="driver-layout driver-workspace">
    <section className="section-heading driver-heading"><div><p className="eyebrow">DRIVER WORKSPACE</p><h1>Your events</h1><p className="muted">Open an event to load or return equipment and review its trip history.</p></div><span className="driver-live-badge"><i /> Live stock limits</span></section>
    {eventsQuery.isPending && <section className="panel"><p className="muted">Loading your assigned events…</p></section>}
    {eventsQuery.isError && <section className="panel driver-notice error-message" role="alert">Could not load your assigned events: {eventsQuery.error.message}<button className="button button-secondary" type="button" onClick={() => void eventsQuery.refetch()}>Try again</button></section>}
    {!eventsQuery.isPending && !eventsQuery.isError && events.length === 0 && <section className="panel driver-empty"><strong>No events assigned yet</strong><span>Ask your admin to assign you to an event. It will appear here when it is ready.</span></section>}
    {events.length > 0 && <section className="driver-event-list">{events.map((event) => <button className="driver-event-card" type="button" key={event.id} onClick={() => { setEventId(event.id); setLocationId(''); setReturnLocationId(''); setOperation('LOAD'); setCorrectionTripId(null); setCorrectionReason(''); }}>
      <span className={`status-badge ${event.status.toLowerCase()}`}>{event.status === 'UPCOMING' ? 'Upcoming' : event.status === 'ACTIVE' ? 'Active' : 'Closed'}</span><strong>{event.name}</strong><span className="driver-event-meta">{new Date(event.startsAt).toLocaleString()} · {event.location}</span><span className="driver-event-action">Open event <b aria-hidden="true">→</b></span>
    </button>)}</section>}
  </div>;

  return <div className="driver-layout driver-workspace">
    <section className="section-heading driver-heading"><div><button type="button" className="driver-back-link" onClick={() => { setEventId(''); setLocationId(''); setCorrectionTripId(null); setCorrectionReason(''); setLines([blankLine()]); }}>← All events</button><p className="eyebrow">EVENT DETAILS</p><h1>{selectedEvent?.name ?? 'Event stock'}</h1><p className="muted">{selectedEvent ? `${new Date(selectedEvent.startsAt).toLocaleString()} · ${selectedEvent.location}` : 'Record what you load and return. See shared event totals and trip history below.'}</p></div><div className="driver-heading-side">{selectedEvent && <span className={`status-badge ${selectedEvent.status.toLowerCase()}`}>{selectedEvent.status === 'UPCOMING' ? 'Upcoming' : selectedEvent.status === 'ACTIVE' ? 'Active' : 'Closed'}</span>}<span className="driver-live-badge"><i />{selectedEvent?.status === 'ACTIVE' ? 'Operations available' : 'Read only'}</span></div></section>
    {itemsQuery.isError && <section className="panel driver-notice error-message" role="alert">Could not load inventory items: {itemsQuery.error.message}</section>}
    {locationsQuery.isError && <section className="panel driver-notice error-message" role="alert">Could not load stock locations: {locationsQuery.error.message}</section>}
    {selectedEvent?.status !== 'ACTIVE' && <section className="panel driver-notice"><strong>{selectedEvent?.status === 'CLOSED' ? 'This event is closed' : 'This event is not active yet'}</strong><span>{selectedEvent?.status === 'CLOSED' ? 'Loading, unloading, and trip corrections are disabled. You can still review totals and history.' : 'The admin must make this event active before you can load or return items.'}</span></section>}
    {selectedEvent?.status === 'ACTIVE' && <section className="panel trip-panel">
      {correctionTripId && <p className="driver-correction-banner" role="status"><strong>Correcting your latest trip</strong><span>The original will stay in the history. Enter the corrected quantities and a reason.</span></p>}
      <div className="driver-form-heading"><div><p className="eyebrow">{correctionTripId ? 'CORRECTION' : 'NEW TRIP'}</p><h2>{correctionTripId ? 'Review trip details' : 'What are you doing?'}</h2></div><div className="operation-toggle" role="group" aria-label="Trip operation">
        <button type="button" disabled={Boolean(correctionTripId)} className={operation === 'LOAD' ? 'toggle-button selected' : 'toggle-button'} onClick={() => changeForm(() => setOperation('LOAD'))}>Load</button>
        <button type="button" disabled={Boolean(correctionTripId)} className={operation === 'UNLOAD' ? 'toggle-button selected' : 'toggle-button'} onClick={() => changeForm(() => setOperation('UNLOAD'))}>Unload return</button>
      </div></div>
      <form className="trip-form" onSubmit={submitTrip}>
        <div className="form-grid two-column">
          <label>Event<select value={eventId} disabled required><option value={eventId}>{selectedEvent?.name ?? 'Selected event'}</option></select></label>
          <label>{operation === 'LOAD' ? 'Load location' : 'Original load location'}<select value={locationId} disabled={Boolean(correctionTripId)} onChange={(event) => changeForm(() => setLocationId(event.target.value))} required><option value="">Choose a stock location</option>{locationOptions}</select></label>
          {operation === 'UNLOAD' && <label>Return warehouse<select value={returnWarehouse} disabled={Boolean(correctionTripId)} onChange={(event) => changeForm(() => setReturnLocationId(event.target.value))} required><option value="">Choose a return warehouse</option>{locationOptions}</select></label>}
        </div>
        {operation === 'LOAD' && <p className="muted reservation-guidance">Available stock is checked when you record the load. Available at this location: {stockRows.reduce((sum, row) => sum + row.quantity, 0)} units.</p>}
        {operation === 'LOAD' && loadBalancesQuery.isPending && <p className="muted">Loading available stock at this location…</p>}
        {operation === 'LOAD' && loadBalancesQuery.isError && <p className="error-message" role="alert">Could not load available stock: {loadBalancesQuery.error.message}</p>}
        {operation === 'UNLOAD' && <p className="muted reservation-guidance">Choose where the items were loaded and where you’re returning them. Enter any damaged or missing units for admin review.</p>}
        {correctionTripId && <><label>Why are you correcting this trip?<input value={correctionReason} maxLength={240} onChange={(event) => changeForm(() => setCorrectionReason(event.target.value))} required /></label><button type="button" className="text-button" onClick={() => { setCorrectionTripId(null); setCorrectionReason(''); setLines([blankLine()]); setFeedback(null); setIdempotencyKey(newIdempotencyKey()); }}>Cancel correction</button></>}
        <div className="trip-lines-heading"><div><p className="eyebrow">ITEMS</p><h2>Items on this trip</h2><p className="muted">Choose each item once and enter a whole quantity.</p></div><button className="button button-secondary button-small" type="button" onClick={() => changeForm(() => setLines((current) => [...current, blankLine()]))} disabled={lines.length >= 100}>+ Add item</button></div>
        {lines.map((line, index) => <div className={`trip-line ${operation === 'LOAD' ? 'load-line' : 'unload-line'}`} key={line.rowId}>
          <label>Item {index + 1}<select value={line.itemId} onChange={(event) => updateLine(line.rowId, 'itemId', event.target.value)} required><option value="">Choose an item</option>{items.filter((item) => !eventId || !locationId || (itemCapacity.get(item.id) ?? 0) > 0 || (correctionTripId !== null && tripPage.find((trip) => trip.id === correctionTripId)?.lines.some((oldLine) => oldLine.itemId === item.id))).map((item) => <option key={item.id} value={item.id}>{item.sku} · {item.name} ({item.unit})</option>)}</select>{line.itemId && <small className="muted">{itemCapacity.get(line.itemId) ?? 0} {operation === 'LOAD' ? 'available' : 'outstanding'} at this location</small>}</label>
          <label>{operation === 'LOAD' ? 'Loaded quantity' : 'Returned intact'}<input type="number" min={operation === 'LOAD' ? '1' : '0'} step="1" value={line.quantity} onChange={(event) => updateLine(line.rowId, 'quantity', event.target.value)} required /></label>
          {operation === 'UNLOAD' && <><label>Damaged<input type="number" min="0" step="1" value={line.damagedQuantity} onChange={(event) => updateLine(line.rowId, 'damagedQuantity', event.target.value)} /></label><label>Reported missing<input type="number" min="0" step="1" value={line.missingQuantity} onChange={(event) => updateLine(line.rowId, 'missingQuantity', event.target.value)} /></label></>}
          {lines.length > 1 && <button className="remove-line" type="button" aria-label={`Remove item line ${index + 1}`} onClick={() => changeForm(() => setLines((current) => current.filter((entry) => entry.rowId !== line.rowId)))}>Remove</button>}
        </div>)}
        <div className="list-more-row">{itemsQuery.hasNextPage && <button className="text-button" type="button" disabled={itemsQuery.isFetchingNextPage} onClick={() => void itemsQuery.fetchNextPage()}>Load more items</button>}{locationsQuery.hasNextPage && <button className="text-button" type="button" disabled={locationsQuery.isFetchingNextPage} onClick={() => void locationsQuery.fetchNextPage()}>Load more locations</button>}{operation === 'LOAD' && loadBalancesQuery.hasNextPage && <button className="text-button" type="button" disabled={loadBalancesQuery.isFetchingNextPage} onClick={() => void loadBalancesQuery.fetchNextPage()}>Load more available stock</button>}</div>
        {itemsQuery.isError && <p className="error-message">{itemsQuery.error.message}</p>}{feedback && <p className={feedback.kind === 'success' ? 'success-message' : 'error-message'} role="status">{feedback.message}</p>}
        <button className="button trip-submit" type="submit" disabled={tripMutation.isPending || events.length === 0 || locations.length === 0 || items.length === 0}>{tripMutation.isPending ? 'Saving trip…' : correctionTripId ? 'Save correction' : `Record ${operation === 'LOAD' ? 'load' : 'unload'} trip`}</button>
      </form>
    </section>}
    {eventId && <>
      <section className="panel driver-data-panel"><div className="driver-panel-title"><div><p className="eyebrow">EVENT TOTALS</p><h2>Items moved so far</h2><p className="muted">Totals across the latest 100 trips, with corrected trips counted once.</p></div></div>
        {tripsQuery.isError ? <p className="error-message" role="alert">Could not load event totals: {tripsQuery.error.message}</p> : tripsQuery.isLoading ? <p className="muted">Loading event totals…</p> : totals.size === 0 ? <div className="driver-empty"><strong>No stock trips yet</strong><span>Totals appear after any assigned driver records a load or return.</span></div> : <div className="driver-total-grid">{[...totals].map(([itemId, total]) => <article className="driver-total-card" key={itemId}><strong>{itemById.get(itemId)?.name ?? itemId}</strong><div><span><b>{total.loaded}</b> loaded</span><span><b>{total.returned}</b> returned</span>{(total.damaged > 0 || total.missing > 0) && <span className="driver-total-notes">{total.damaged} damaged · {total.missing} reported missing</span>}</div></article>)}</div>}
      </section>
      <section className="panel driver-data-panel"><div className="driver-panel-title"><div><p className="eyebrow">TRIP HISTORY</p><h2>Recent event activity</h2><p className="muted">Latest 100 trips, including returned items and corrections.</p></div></div>
        {tripsQuery.isError ? <p className="error-message" role="alert">Could not load trip history.</p> : tripsQuery.isLoading ? <p className="muted">Loading trip history…</p> : tripPage.length === 0 ? <div className="driver-empty"><strong>Nothing recorded yet</strong><span>Once a trip is saved, you’ll see its items and quantities here.</span></div> : <div className="driver-history-list">{tripPage.map((trip, index) => <article className="driver-history-card" key={trip.id}><span className={`driver-history-icon ${trip.operation.toLowerCase()}`}>{trip.operation === 'LOAD' ? '↑' : '↓'}</span><div className="driver-history-content"><div className="driver-history-heading"><div><strong>{trip.operation === 'LOAD' ? 'Loaded items' : 'Returned items'}</strong>{trip.correctsTripId && <span className="driver-correction-tag">Correction</span>}</div><time>{new Date(trip.createdAt).toLocaleString()}</time></div><p className="muted">Recorded by {trip.actorDisplayName ?? 'Name unavailable'}</p><p className="muted">Loaded from {locationNames.get(trip.locationId) ?? trip.locationId}{trip.operation === 'UNLOAD' && ` · Returned to ${locationNames.get(trip.returnLocationId ?? trip.locationId) ?? (trip.returnLocationId ?? trip.locationId)}`}</p><ul>{trip.lines.map((line) => <li key={line.itemId}><span>{itemById.get(line.itemId)?.name ?? line.itemId}</span><strong>{trip.operation === 'LOAD' ? `${line.quantity} loaded` : `${line.quantity} returned`}</strong>{line.damagedQuantity > 0 && <small>{line.damagedQuantity} damaged</small>}{line.missingQuantity > 0 && <small>{line.missingQuantity} reported missing</small>}</li>)}</ul>{trip.correctionReason && <p className="driver-history-reason">Reason: {trip.correctionReason}</p>}{selectedEvent?.status === 'ACTIVE' && index === 0 && trip.actorClerkUserId === userId && !correctionTripId && <button type="button" className="text-button" onClick={() => { setIdempotencyKey(newIdempotencyKey()); setFeedback(null); setCorrectionTripId(trip.id); setOperation(trip.operation); setLocationId(trip.locationId); setCorrectionReason(''); setLines(trip.lines.map((line) => ({ rowId: crypto.randomUUID(), itemId: line.itemId, quantity: String(line.quantity), damagedQuantity: String(line.damagedQuantity), missingQuantity: String(line.missingQuantity) }))); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>Correct this trip</button>}</div></article>)}</div>}
      </section>
    </>}
  </div>;
}
