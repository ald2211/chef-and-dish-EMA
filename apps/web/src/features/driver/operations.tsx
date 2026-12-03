import { useEffect, useRef, useState } from 'react';
import { useAuth } from '@clerk/react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDownToLine, ArrowRight, ArrowUpFromLine, CalendarDays, Check, MapPin, Pencil, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { ErrorState, LoadingState } from '../../shared/components/data-state.js';
import { EventBreadcrumb } from '../../shared/components/event-breadcrumb.js';
import { z } from 'zod';
import { apiRequest, eventStockLinesSchema, eventsResponseSchema, itemPageSchema, tripListSchema, tripResponseSchema, type EventAllocation } from '../../shared/api.js';
import { useEventAllocations } from '../inventory/event-allocations.js';
import { EventTripEntry } from '../inventory/event-trip-entry.js';
import { DriverLoadChecklist } from './load-checklist.js';

function requireToken(token: string | null): string {
  if (!token) throw new Error('Your session expired. Please sign in again.');
  return token;
}

function newIdempotencyKey(): string { return crypto.randomUUID(); }

const eventStockRefreshMs = 15_000;
const driverDateTime = new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: 'numeric', minute: '2-digit' });

const tripRequestSchema = z.object({
  eventId: z.string().regex(/^[0-9a-fA-F]{24}$/),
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
      if ((line.quantity + (line.damagedQuantity ?? 0) + (line.missingQuantity ?? 0)) < 1) context.addIssue({ code: 'custom', path: [index], message: 'Enter a quantity for the trip.' });
    });
  })
}).strict();

interface TripLineForm { rowId: string; itemId: string; quantity: string; missingQuantity: string; }
function blankLine(): TripLineForm { return { rowId: crypto.randomUUID(), itemId: '', quantity: '1', missingQuantity: '0' }; }

export function DriverOperations() {
  const { getToken, userId } = useAuth();
  const queryClient = useQueryClient();
  const [eventId, setEventId] = useState('');
  const [operation, setOperation] = useState<'LOAD' | 'UNLOAD'>('LOAD');
  const [lines, setLines] = useState<TripLineForm[]>([]);
  const [idempotencyKey, setIdempotencyKey] = useState(newIdempotencyKey);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [correctionTripId, setCorrectionTripId] = useState<string | null>(null);
  const [correctionReason, setCorrectionReason] = useState('');
  const eventHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!eventId) return;
    eventHeading.current?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }, [eventId]);

  const eventsQuery = useQuery({ queryKey: ['events'], queryFn: async () => apiRequest('/events', requireToken(await getToken()), eventsResponseSchema) });
  const events = eventsQuery.data?.data ?? [];
  const selectedEvent = events.find((event) => event.id === eventId);
  const stockRefreshInterval = selectedEvent?.status === 'ACTIVE' ? eventStockRefreshMs : false;
  const itemsQuery = useInfiniteQuery({
    queryKey: ['inventory', 'items'], initialPageParam: 'first',
    queryFn: async ({ pageParam }) => { const params = new URLSearchParams({ limit: '100' }); if (pageParam !== 'first') params.set('after', pageParam); return apiRequest(`/inventory/items?${params}`, requireToken(await getToken()), itemPageSchema); },
    getNextPageParam: (lastPage) => lastPage.pagination.nextCursor ?? undefined
  });
  const allocationsQuery = useEventAllocations(eventId, selectedEvent?.status === 'CLOSED' ? false : eventStockRefreshMs);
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
  const allocations = allocationsQuery.data?.pages.flatMap((page) => page.data) ?? [];
  const returnRows = outstandingQuery.data?.data ?? [];
  const stockRows = operation === 'LOAD' ? allocations : returnRows.map((row) => ({ itemId: row.itemId, quantity: row.remainingToReturnQuantity }));
  const tripPage = tripsQuery.data?.data ?? [];
  const itemById = new Map(items.map((item) => [item.id, item]));
  for (const row of allocations) if (row.item) itemById.set(row.itemId, row.item);
  const correctionTrip = tripPage.find((trip) => trip.id === correctionTripId);
  const itemCapacity = new Map(stockRows.map((row) => [row.itemId, row.quantity]));
  const choosingLoad = operation === 'LOAD' && !correctionTripId;
  const hasReleasedSelection = choosingLoad && allocationsQuery.isSuccess && lines.some((line) => !itemCapacity.has(line.itemId));
  const currentStock = operation === 'LOAD' ? allocationsQuery : outstandingQuery;

  const checklist = allocationsQuery.isPending ? <LoadingState label="Loading the checklist" />
    : allocationsQuery.isError ? <p className="error-message" role="alert">Could not load the checklist. <button type="button" className="text-button" onClick={() => void allocationsQuery.refetch()}>Retry checklist</button></p>
    : allocations.length === 0 ? <p className="muted">No items allocated yet. Ask an admin to allocate stock for this event.</p>
    : <DriverLoadChecklist rows={allocations} selected={choosingLoad ? lines : []}
      disabled={selectedEvent?.status !== 'ACTIVE' || tripMutation.isPending}
      onToggle={toggleLoadItem}
      onQuantity={(itemId, quantity) => changeForm(() => setLines((current) => current.map((line) => line.itemId === itemId ? { ...line, quantity } : line)))} />;

  const moreAllocations = allocationsQuery.hasNextPage && <button className="text-button" type="button" disabled={allocationsQuery.isFetchingNextPage || tripMutation.isPending} onClick={() => void allocationsQuery.fetchNextPage()}>Show more allocations</button>;

  function changeForm(action: () => void) { action(); setIdempotencyKey(newIdempotencyKey()); setFeedback(null); }
  function changeOperation(next: 'LOAD' | 'UNLOAD') {
    if (next === operation) return;
    changeForm(() => {
      setOperation(next);
      setLines(next === 'LOAD' ? [] : [blankLine()]);
    });
  }
  function toggleLoadItem(row: EventAllocation) {
    changeForm(() => setLines((current) => current.some((line) => line.itemId === row.itemId)
      ? current.filter((line) => line.itemId !== row.itemId)
      : [...current, { ...blankLine(), itemId: row.itemId, quantity: String(row.quantity) }]));
  }

  function submitTrip(formEvent: React.FormEvent<HTMLFormElement>) {
    formEvent.preventDefault();
    if (tripMutation.isPending) return;
    if (selectedEvent?.status !== 'ACTIVE') { setFeedback('Loading and unloading are available only while the event is active.'); return; }
    const parsedLines = lines.map((line) => {
      const base = { itemId: line.itemId, quantity: Number(line.quantity) };
      if (operation === 'LOAD') return base;
      const historicalDamage = correctionTrip?.lines.find((oldLine) => oldLine.itemId === line.itemId)?.damagedQuantity ?? 0;
      return { ...base, ...(historicalDamage ? { damagedQuantity: historicalDamage } : {}), missingQuantity: Number(line.missingQuantity) };
    });
    const parsed = tripRequestSchema.safeParse({ eventId, lines: parsedLines });
    if (!parsed.success) { setFeedback(parsed.error.issues[0]?.message ?? 'Check the trip details.'); return; }
    if (correctionTripId && !correctionReason.trim()) { setFeedback('Enter why this trip needs correction.'); return; }
    tripMutation.mutate({ body: parsed.data, correctionTripId, reason: correctionReason.trim(), operation }, {
      onSuccess: async (result) => {
        const missingCount = result.data.lines.reduce((sum, line) => sum + line.missingQuantity, 0);
        setFeedback(null);
        const recorded = result.data.operation === 'LOAD' ? 'Load trip recorded.' : 'Unload trip recorded.';
        if (missingCount) toast.success(recorded, { description: `${missingCount} reported missing. An admin will review the report during reconciliation.` });
        else toast.success(recorded);
        setLines(operation === 'LOAD' ? [] : [blankLine()]); setIdempotencyKey(newIdempotencyKey());
        setCorrectionTripId(null); setCorrectionReason('');
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ['inventory', 'balances'] }),
          queryClient.invalidateQueries({ queryKey: ['inventory', 'event-allocations', eventId] }),
          queryClient.invalidateQueries({ queryKey: ['inventory', 'movements'] }),
          queryClient.invalidateQueries({ queryKey: ['inventory', 'outstanding', eventId] }),
          queryClient.invalidateQueries({ queryKey: ['inventory', 'trips', eventId] }),
          queryClient.invalidateQueries({ queryKey: ['reports', 'event-audit', eventId] }),
          queryClient.invalidateQueries({ queryKey: ['reports', 'event-missing-stock', eventId] })
        ]);
      }, onError: (error) => {
        setFeedback(error.message);
        if (operation === 'LOAD') void allocationsQuery.refetch();
        else void outstandingQuery.refetch();
      }
    });
  }
  function updateLine(rowId: string, field: keyof Omit<TripLineForm, 'rowId'>, value: string) {
    changeForm(() => setLines((current) => current.map((line) => line.rowId === rowId ? { ...line, [field]: value } : line)));
  }
  function backToEvents() {
    setEventId('');
    setCorrectionTripId(null);
    setCorrectionReason('');
    setLines([blankLine()]);
    window.requestAnimationFrame(() => document.getElementById(`driver-event-${eventId}`)?.focus());
  }
  function beginCorrection(trip: (typeof tripPage)[number]) {
    changeForm(() => {
      setCorrectionTripId(trip.id);
      setOperation(trip.operation);
      setCorrectionReason('');
      setLines(trip.lines.map((line) => ({
        rowId: crypto.randomUUID(), itemId: line.itemId, quantity: String(line.quantity), missingQuantity: String(line.missingQuantity)
      })));
    });
    eventHeading.current?.focus({ preventScroll: true });
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: reducedMotion ? 'auto' : 'smooth' });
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
    {eventsQuery.isPending && <LoadingState label="Loading your assigned events" layout="cards" className="driver-event-list" />}
    {eventsQuery.isError && <section className="panel"><ErrorState title="Could not load your assigned events" message={eventsQuery.error.message} onRetry={() => void eventsQuery.refetch()} retrying={eventsQuery.isFetching} /></section>}
    {!eventsQuery.isPending && !eventsQuery.isError && events.length === 0 && <section className="panel driver-empty"><strong>No events assigned yet</strong><span>Ask your admin to assign you to an event. It will appear here when it is ready.</span></section>}
    {events.length > 0 && <section className="driver-event-list">{events.map((event) => <button className="driver-event-card" id={`driver-event-${event.id}`} type="button" key={event.id} onClick={() => { setEventId(event.id); setOperation('LOAD'); setLines([]); setFeedback(null); setIdempotencyKey(newIdempotencyKey()); setCorrectionTripId(null); setCorrectionReason(''); }}>
      <span className={`status-badge ${event.status.toLowerCase()}`}>{event.status === 'UPCOMING' ? 'Upcoming' : event.status === 'ACTIVE' ? 'Active' : 'Closed'}</span><strong>{event.name}</strong><span className="driver-event-meta">{new Date(event.startsAt).toLocaleString()} · {event.location}</span><span className="driver-event-action">Open event <ArrowRight aria-hidden="true" size={17} /></span>
    </button>)}</section>}
  </div>;

  const eventName = selectedEvent?.name ?? 'Event stock';
  return <div className="driver-layout driver-workspace driver-event-detail">
    <EventBreadcrumb eventName={eventName} onBack={backToEvents} disabled={tripMutation.isPending} />
    <section className="driver-event-summary" aria-labelledby="driver-event-title">
      <div className="driver-event-summary-heading">
        <h1 id="driver-event-title" ref={eventHeading} tabIndex={-1}>{eventName}</h1>
        {selectedEvent && <span className={`status-badge ${selectedEvent.status.toLowerCase()}`}>{selectedEvent.status === 'UPCOMING' ? 'Upcoming' : selectedEvent.status === 'ACTIVE' ? 'Active' : 'Closed'}</span>}
      </div>
      {selectedEvent && <ul className="driver-event-facts">
        <li><CalendarDays size={16} aria-hidden="true" /><time dateTime={selectedEvent.startsAt}>{driverDateTime.format(new Date(selectedEvent.startsAt))}</time></li>
        <li><MapPin size={16} aria-hidden="true" /><span>{selectedEvent.location}</span></li>
      </ul>}
    </section>
    {itemsQuery.isError && <section className="panel driver-notice error-message" role="alert">Could not load inventory items: {itemsQuery.error.message}</section>}
    {selectedEvent?.status !== 'ACTIVE' && <section className="panel driver-notice driver-event-notice">
      <strong>{selectedEvent?.status === 'CLOSED' ? 'This event is closed' : 'This event is not active yet'}</strong>
      <p className="muted">{selectedEvent?.status === 'CLOSED' ? 'Loading, unloading, and trip corrections are disabled. You can still review totals and history.' : 'The admin must make this event active before you can load or return items.'}</p>
    </section>}
    {selectedEvent?.status === 'UPCOMING' && <section className="panel"><h2>Load checklist</h2>{checklist}{moreAllocations}</section>}
    {selectedEvent?.status === 'ACTIVE' && <section className="panel trip-panel">
      {correctionTripId && <p className="driver-correction-banner" role="status"><strong>Correcting your latest trip</strong><span>The original will stay in the history. Enter the corrected quantities and a reason.</span></p>}
      <div className="driver-form-heading"><div><p className="eyebrow">{correctionTripId ? 'CORRECTION' : 'NEW TRIP'}</p><h2>{correctionTripId ? 'Review trip details' : 'What are you doing?'}</h2></div><div className="operation-toggle" role="group" aria-label="Trip operation">
        <button type="button" aria-pressed={operation === 'LOAD'} disabled={Boolean(correctionTripId) || tripMutation.isPending} className={operation === 'LOAD' ? 'toggle-button selected' : 'toggle-button'} onClick={() => changeOperation('LOAD')}><ArrowUpFromLine aria-hidden="true" size={16} />Load</button>
        <button type="button" aria-pressed={operation === 'UNLOAD'} disabled={Boolean(correctionTripId) || tripMutation.isPending} className={operation === 'UNLOAD' ? 'toggle-button selected' : 'toggle-button'} onClick={() => changeOperation('UNLOAD')}><ArrowDownToLine aria-hidden="true" size={16} />Unload return</button>
      </div></div>
      <form className="trip-form" onSubmit={submitTrip}>
        {choosingLoad && <div>
          <h2>Load checklist</h2>
          <p className="muted">Check the items on this trip and adjust the quantity for partial loads.</p>
          {checklist}
          {moreAllocations}
          {hasReleasedSelection && <p className="error-message" role="status">An allocation selected for this trip was released. <button type="button" className="text-button" onClick={() => changeForm(() => setLines((current) => current.filter((line) => itemCapacity.has(line.itemId))))}>Remove released items</button></p>}
        </div>}
        {operation === 'UNLOAD' && outstandingQuery.isPending && <LoadingState label="Loading outstanding stock" layout="table" />}
        {operation === 'UNLOAD' && outstandingQuery.isError && <p className="error-message" role="alert">Could not load outstanding stock. <button type="button" className="text-button" onClick={() => void outstandingQuery.refetch()}>Retry outstanding stock</button></p>}
        {operation === 'UNLOAD' && <p className="muted reservation-guidance">Record the quantities you returned and report any missing items for admin review.</p>}
        {operation === 'UNLOAD' && outstandingQuery.isSuccess && <p className="muted" aria-live="polite">
          {returnRows.reduce((sum, row) => sum + row.remainingToReturnQuantity, 0)} still to return · {returnRows.reduce((sum, row) => sum + row.reportedMissingQuantity, 0)} reported missing · {returnRows.reduce((sum, row) => sum + row.awaitingCloseQuantity, 0)} returned and awaiting close
        </p>}
        {correctionTripId && <><label>Why are you correcting this trip?<input value={correctionReason} disabled={tripMutation.isPending} maxLength={240} onChange={(event) => changeForm(() => setCorrectionReason(event.target.value))} required /></label><button type="button" className="text-button" disabled={tripMutation.isPending} onClick={() => { setCorrectionTripId(null); setCorrectionReason(''); setLines(operation === 'LOAD' ? [] : [blankLine()]); setFeedback(null); setIdempotencyKey(newIdempotencyKey()); }}>Cancel correction</button></>}
        {!choosingLoad && <>
          <div className="trip-lines-heading"><div><h2>Items on this trip</h2><p className="muted">Choose each item once and enter a whole quantity.</p></div><button className="button button-secondary button-small" type="button" onClick={() => changeForm(() => setLines((current) => [...current, blankLine()]))} disabled={tripMutation.isPending || lines.length >= 100}><Plus aria-hidden="true" size={15} />Add item</button></div>
          {lines.map((line, index) => <div className="trip-line load-line" key={line.rowId}>
            <label>Item {index + 1}<select value={line.itemId} disabled={tripMutation.isPending} onChange={(event) => updateLine(line.rowId, 'itemId', event.target.value)} required><option value="">Choose an item</option>{[...itemById.values()].filter((item) => item.id === line.itemId || (itemCapacity.get(item.id) ?? 0) > 0 || correctionTrip?.lines.some((oldLine) => oldLine.itemId === item.id)).map((item) => <option key={item.id} value={item.id}>{item.name} ({item.unit})</option>)}</select>{line.itemId && <small className="muted">{itemCapacity.get(line.itemId) ?? 0} {operation === 'LOAD' ? 'remaining in allocation' : 'still to return'}</small>}</label>
            <label>{operation === 'LOAD' ? 'Loaded quantity' : 'Returned intact'}<input type="number" inputMode="numeric" min={operation === 'LOAD' ? '1' : '0'} step="1" value={line.quantity} disabled={tripMutation.isPending} onChange={(event) => updateLine(line.rowId, 'quantity', event.target.value)} required /></label>
            {operation === 'UNLOAD' && <label>Reported missing<input type="number" inputMode="numeric" min="0" step="1" value={line.missingQuantity} disabled={tripMutation.isPending} onChange={(event) => updateLine(line.rowId, 'missingQuantity', event.target.value)} /></label>}
            {lines.length > 1 && <button className="remove-line" type="button" disabled={tripMutation.isPending} aria-label={`Remove item line ${index + 1}`} onClick={() => changeForm(() => setLines((current) => current.filter((entry) => entry.rowId !== line.rowId)))}>Remove</button>}
          </div>)}
          <div className="list-more-row">{itemsQuery.hasNextPage && <button className="text-button" type="button" disabled={itemsQuery.isFetchingNextPage} onClick={() => void itemsQuery.fetchNextPage()}>Load more items</button>}{operation === 'LOAD' && moreAllocations}</div>
        </>}
        {feedback && <p className="error-message" role="status">{feedback}</p>}
        <button className="button trip-submit" type="submit" disabled={tripMutation.isPending || !lines.length || hasReleasedSelection || (!correctionTripId && (currentStock.isPending || currentStock.isError))}><Check aria-hidden="true" size={18} />{tripMutation.isPending ? 'Saving trip…' : correctionTripId ? 'Save correction' : `Record ${operation === 'LOAD' ? 'load' : 'unload'} trip`}</button>
      </form>
    </section>}
    {eventId && <>
      <section className="panel driver-data-panel"><div className="driver-panel-title"><div><p className="eyebrow">EVENT TOTALS</p><h2>Items moved so far</h2><p className="muted">Totals across the latest 100 trips, with corrected trips counted once.</p></div></div>
        {tripsQuery.isError ? <p className="error-message" role="alert">Could not load event totals: {tripsQuery.error.message}</p> : tripsQuery.isLoading ? <LoadingState label="Loading event totals" layout="cards" className="driver-total-grid" /> : totals.size === 0 ? <div className="driver-empty"><strong>No stock trips yet</strong><span>Totals appear after any assigned driver records a load or return.</span></div> : <div className="driver-total-grid">{[...totals].map(([itemId, total]) => <article className="driver-total-card" key={itemId}><strong>{itemById.get(itemId)?.name ?? itemId}</strong><div><span><b>{total.loaded}</b> loaded</span><span><b>{total.returned}</b> returned</span>{(total.damaged > 0 || total.missing > 0) && <span className="driver-total-notes">{total.damaged > 0 && <>{total.damaged} damaged</>}{total.damaged > 0 && total.missing > 0 && " · "}{total.missing > 0 && <>{total.missing} reported missing</>}</span>}</div></article>)}</div>}
      </section>
      <section className="panel driver-data-panel"><div className="driver-panel-title"><div><p className="eyebrow">TRIP HISTORY</p><h2>Recent event activity</h2><p className="muted">Latest 100 trips, including returned items and corrections.</p></div></div>
        {tripsQuery.isError ? <ErrorState title="Could not load trip history" message={tripsQuery.error.message} onRetry={() => void tripsQuery.refetch()} retrying={tripsQuery.isFetching} /> : tripsQuery.isLoading ? <LoadingState label="Loading trip history" /> : tripPage.length === 0 ? <div className="driver-empty"><strong>Nothing recorded yet</strong><span>Once a trip is saved, you’ll see its items and quantities here.</span></div> : <div className="event-trip-list">{tripPage.map((trip, index) => <EventTripEntry
          key={trip.id} trip={trip} dateLabel={driverDateTime.format(new Date(trip.createdAt))}
          itemName={(id) => itemById.get(id)?.name ?? id}>
          {selectedEvent?.status === 'ACTIVE' && index === 0 && trip.actorClerkUserId === userId && !correctionTripId && !tripMutation.isPending &&
            <button type="button" className="button button-secondary driver-correct-trip" onClick={() => beginCorrection(trip)}>
              <Pencil size={16} aria-hidden="true" />Correct this trip
            </button>}
        </EventTripEntry>)}</div>}
      </section>
    </>}
  </div>;
}
