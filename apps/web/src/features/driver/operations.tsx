import { useEffect, useRef, useState } from 'react';
import { useAuth } from '@clerk/react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDownToLine, ArrowRight, ArrowUpFromLine, CalendarDays, Check, History, MapPin, Pencil, Plus, X } from 'lucide-react';
import { toast } from 'sonner';
import { ErrorState, LoadingState } from '../../shared/components/data-state.js';
import { WorkspaceBreadcrumb } from '../../shared/components/workspace-breadcrumb.js';
import { Button, NativeSelect, Spinner } from '../../shared/components/ui.js';
import { z } from 'zod';
import { ApiError, apiRequest, eventCursorPageSchema, eventResponseSchema, eventStockLinesSchema, itemPageSchema, tripListSchema, tripResponseSchema, type EventAllocation } from '../../shared/api.js';
import { useEventAllocations } from '../inventory/event-allocations.js';
import { EventTripEntry } from '../inventory/event-trip-entry.js';
import { DriverDisclosure, DriverLoadChecklist } from './load-checklist.js';

function requireToken(token: string | null): string {
  if (!token) throw new Error('Your session expired. Please sign in again.');
  return token;
}

function newIdempotencyKey(): string { return crypto.randomUUID(); }

const eventStockRefreshMs = 15_000;
const driverEventPageSize = 50;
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
const unloadQuantity = z.string().trim().regex(/^\d+$/).transform(Number).pipe(z.int().nonnegative());
type UnloadField = 'itemId' | 'quantity' | 'missingQuantity';
type UnloadError = { field: UnloadField; message: string };
const unloadFieldId = (rowId: string, field: UnloadField) => `unload-${rowId}-${field}`;

function validateUnloadLine(line: TripLineForm, duplicate: boolean, limit: number | undefined, historicalDamage: number): UnloadError | undefined {
  if (!line.itemId) return { field: 'itemId', message: 'Choose an item to unload.' };
  if (duplicate) return { field: 'itemId', message: 'Choose each item only once per trip.' };
  const returned = unloadQuantity.safeParse(line.quantity);
  const missing = unloadQuantity.safeParse(line.missingQuantity.trim() || '0');
  if (!returned.success) return { field: 'quantity', message: 'Enter a whole number of 0 or more.' };
  if (!missing.success) return { field: 'missingQuantity', message: 'Enter a whole number of 0 or more.' };
  const total = returned.data + missing.data + historicalDamage;
  if (total === 0) return { field: 'quantity', message: 'Enter at least one returned or missing unit.' };
  if (limit !== undefined && total > limit) {
    return { field: 'quantity', message: `Returned and missing quantities combined cannot exceed ${limit} still to return.` };
  }
  return undefined;
}

export function DriverOperations({ eventId, onOpen, onBack, assignmentRemoved = false }: {
  eventId: string; onOpen: (id: string) => void; onBack: () => void; assignmentRemoved?: boolean;
}) {
  const { getToken, userId } = useAuth();
  const queryClient = useQueryClient();
  const [formEventId, setFormEventId] = useState(eventId);
  const [operation, setOperation] = useState<'LOAD' | 'UNLOAD'>('LOAD');
  const [lines, setLines] = useState<TripLineForm[]>([]);
  const [idempotencyKey, setIdempotencyKey] = useState(newIdempotencyKey);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [showUnloadErrors, setShowUnloadErrors] = useState(false);
  const [correctionTripId, setCorrectionTripId] = useState<string | null>(null);
  const [correctionReason, setCorrectionReason] = useState('');
  const [correctionConflict, setCorrectionConflict] = useState(false);
  const eventHeading = useRef<HTMLHeadingElement>(null);
  const previousEventId = useRef(eventId);
  if (formEventId !== eventId) {
    setFormEventId(eventId);
    setOperation('LOAD');
    setLines([]);
    setIdempotencyKey(newIdempotencyKey());
    setFeedback(null);
    setShowUnloadErrors(false);
    setCorrectionTripId(null);
    setCorrectionReason('');
    setCorrectionConflict(false);
  }
  useEffect(() => {
    const previous = previousEventId.current;
    previousEventId.current = eventId;
    if (!previous || eventId) return;
    const frame = window.requestAnimationFrame(() => document.getElementById(`driver-event-${previous}`)?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [eventId]);
  const eventQuery = useQuery({
    queryKey: ['events', 'driver', 'detail', eventId], enabled: Boolean(eventId),
    queryFn: async ({ signal }) => apiRequest(`/events/${eventId}`, requireToken(await getToken()), eventResponseSchema, { signal }),
    retry: (failureCount, error) => !(error instanceof ApiError && [401, 403, 404].includes(error.status)) && failureCount < 2
  });
  const eventUnavailable = eventQuery.error instanceof ApiError && [403, 404].includes(eventQuery.error.status);
  const selectedEvent = eventId && !eventUnavailable ? eventQuery.data?.data : undefined;
  const accessibleEventId = selectedEvent ? selectedEvent.id : '';
  useEffect(() => {
    if (!accessibleEventId) return;
    eventHeading.current?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }, [accessibleEventId]);

  const eventsQuery = useInfiniteQuery({
    queryKey: ['events', 'driver', 'list'], enabled: !eventId || eventUnavailable, initialPageParam: '',
    queryFn: async ({ pageParam, signal }) => {
      const params = new URLSearchParams({ limit: String(driverEventPageSize) });
      if (pageParam) params.set('after', pageParam);
      return apiRequest(`/events?${params}`, requireToken(await getToken()), eventCursorPageSchema, { signal });
    },
    getNextPageParam: (page) => page.pagination.nextCursor ?? undefined
  });
  const events = eventsQuery.data?.pages.flatMap((page) => page.data) ?? [];
  const stockRefreshInterval = selectedEvent?.status === 'ACTIVE' ? eventStockRefreshMs : false;
  const itemsQuery = useInfiniteQuery({
    queryKey: ['inventory', 'items'], initialPageParam: 'first',
    queryFn: async ({ pageParam }) => { const params = new URLSearchParams({ limit: '100' }); if (pageParam !== 'first') params.set('after', pageParam); return apiRequest(`/inventory/items?${params}`, requireToken(await getToken()), itemPageSchema); },
    getNextPageParam: (lastPage) => lastPage.pagination.nextCursor ?? undefined
  });
  const allocationsQuery = useEventAllocations(accessibleEventId, selectedEvent?.status === 'CLOSED' ? false : eventStockRefreshMs);
  const outstandingQuery = useQuery({
    queryKey: ['inventory', 'outstanding', eventId], enabled: Boolean(accessibleEventId),
    refetchInterval: stockRefreshInterval,
    queryFn: async () => apiRequest(`/inventory/events/${eventId}/outstanding`, requireToken(await getToken()), eventStockLinesSchema)
  });
  const tripsQuery = useQuery({
    queryKey: ['inventory', 'trips', eventId], enabled: Boolean(accessibleEventId),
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
  const correctionOutdated = Boolean(correctionTripId && (correctionConflict || (tripsQuery.data && tripPage[0]?.id !== correctionTripId)));
  const itemById = new Map(items.map((item) => [item.id, item]));
  for (const row of allocations) if (row.item) itemById.set(row.itemId, row.item);
  const correctionTrip = tripPage.find((trip) => trip.id === correctionTripId);
  const itemCapacity = new Map(stockRows.map((row) => [row.itemId, row.quantity]));
  const unloadErrors = new Map<string, UnloadError>();
  if (operation === 'UNLOAD') {
    const seen = new Set<string>();
    for (const line of lines) {
      const limit = !correctionTripId && outstandingQuery.isSuccess ? itemCapacity.get(line.itemId) ?? 0 : undefined;
      const damage = correctionTrip?.lines.find((original) => original.itemId === line.itemId)?.damagedQuantity ?? 0;
      const error = validateUnloadLine(line, seen.has(line.itemId), limit, damage);
      if (error) unloadErrors.set(line.rowId, error);
      seen.add(line.itemId);
    }
  }
  const choosingLoad = operation === 'LOAD' && !correctionTripId;
  const nothingToLoad = choosingLoad && allocationsQuery.isSuccess && !allocationsQuery.hasNextPage && !allocations.some((row) => row.quantity > 0);
  const nothingToUnload = operation === 'UNLOAD' && !correctionTripId && outstandingQuery.isSuccess && !returnRows.some((row) => row.remainingToReturnQuantity > 0);
  const noTripWork = nothingToLoad || nothingToUnload;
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
      setShowUnloadErrors(false);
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
    if (tripMutation.isPending || correctionOutdated || noTripWork) return;
    if (selectedEvent?.status !== 'ACTIVE') { setFeedback('Loading and unloading are available only while the event is active.'); return; }
    const firstInvalid = unloadErrors.entries().next().value;
    if (operation === 'UNLOAD' && firstInvalid) {
      const [rowId, error] = firstInvalid;
      setShowUnloadErrors(true);
      const input = document.getElementById(unloadFieldId(rowId, error.field));
      const checklist = input?.closest('details');
      if (checklist) checklist.open = true;
      input?.focus();
      return;
    }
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
        const recorded = result.data.operation === 'LOAD' ? 'Load trip recorded.' : 'Unload trip recorded.';
        if (missingCount) toast.success(recorded, { description: `${missingCount} reported missing. An admin will review the report during reconciliation.` });
        else toast.success(recorded);
        if (previousEventId.current === eventId) {
          setFeedback(null);
          setShowUnloadErrors(false);
          setLines(operation === 'LOAD' ? [] : [blankLine()]);
          setIdempotencyKey(newIdempotencyKey());
          setCorrectionTripId(null);
          setCorrectionReason('');
        }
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
        if (previousEventId.current !== eventId) {
          toast.error(error.message);
          return;
        }
        if (correctionTripId && error instanceof ApiError && error.code === 'TRIP_NOT_LATEST') {
          setCorrectionConflict(true);
          setFeedback(null);
          void tripsQuery.refetch();
        } else {
          setFeedback(error.message);
        }
        if (operation === 'LOAD') void allocationsQuery.refetch();
        else void outstandingQuery.refetch();
      }
    });
  }
  function updateLine(rowId: string, field: keyof Omit<TripLineForm, 'rowId'>, value: string) {
    changeForm(() => setLines((current) => current.map((line) => line.rowId === rowId ? { ...line, [field]: value } : line)));
  }
  async function beginCorrection(trip: (typeof tripPage)[number]) {
    const heading = eventHeading.current;
    const refreshed = await tripsQuery.refetch({ cancelRefetch: false });
    if (!heading || heading !== eventHeading.current) return;
    if (refreshed.isError) {
      toast.error('Could not check the latest trip. Try again from Trip History.');
      return;
    }
    if (refreshed.data?.data[0]?.id !== trip.id) {
      toast.info('A newer trip was recorded. Review the latest entry in Trip History.');
      return;
    }
    changeForm(() => {
      setCorrectionTripId(trip.id);
      setOperation(trip.operation);
      setShowUnloadErrors(false);
      setCorrectionConflict(false);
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

  if (!selectedEvent) return <div className="driver-layout driver-workspace">
    <section className="section-heading"><div><p className="eyebrow">DRIVER WORKSPACE</p><h1>Your events</h1><p className="muted">Open an event to load or return equipment and review its trip history.</p></div></section>
    {assignmentRemoved && <p className="muted" role="status">An event assignment was removed.</p>}
    {eventUnavailable && <p className="muted" role="status">This event is no longer available.</p>}
    {eventId && !eventUnavailable ? (eventQuery.isError
      ? <section className="panel"><ErrorState title="Could not open the event" message={eventQuery.error.message} onRetry={() => void eventQuery.refetch()} retrying={eventQuery.isFetching} />
        <Button variant="outline" onClick={onBack}>Your events</Button></section>
      : <LoadingState label="Loading event details" layout="cards" className="driver-event-list" />) : <>
    {eventsQuery.isPending && <LoadingState label="Loading your assigned events" layout="cards" className="driver-event-list" />}
    {eventsQuery.isError && !eventsQuery.data && <section className="panel"><ErrorState title="Could not load your assigned events" message={eventsQuery.error.message} onRetry={() => void eventsQuery.refetch()} retrying={eventsQuery.isFetching} /></section>}
    {eventsQuery.isSuccess && events.length === 0 && <section className="panel driver-empty"><strong>No events assigned yet</strong><span>Ask your admin to assign you to an event. It will appear here when it is ready.</span></section>}
    {events.length > 0 && <section className="driver-event-list">{events.map((event) => <button className="driver-event-card" id={`driver-event-${event.id}`} type="button" key={event.id} onClick={() => onOpen(event.id)}>
      <span className={`status-badge ${event.status.toLowerCase()}`}>{event.status === 'UPCOMING' ? 'Upcoming' : event.status === 'ACTIVE' ? 'Active' : 'Closed'}</span><strong>{event.name}</strong><span className="driver-event-meta">{new Date(event.startsAt).toLocaleString()} · {event.location}</span><span className="driver-event-action">Open event <ArrowRight aria-hidden="true" size={17} /></span>
    </button>)}</section>}
    {eventsQuery.hasNextPage && <div className="list-more-row">
      <Button variant="outline" className="driver-events-more" aria-busy={eventsQuery.isFetchingNextPage} disabled={eventsQuery.isFetching}
        onClick={() => void eventsQuery.fetchNextPage({ cancelRefetch: false })}>
        {eventsQuery.isFetchingNextPage ? <><Spinner />Loading events…</> : eventsQuery.isFetchNextPageError ? 'Retry loading events' : 'Load more events'}
      </Button>
    </div>}
    </>}
  </div>;

  const eventName = selectedEvent?.name ?? 'Event stock';
  return <div className="driver-layout driver-workspace driver-event-detail">
    <WorkspaceBreadcrumb parentLabel="Events" currentLabel={eventName} backLabel="All events" onBack={onBack} disabled={tripMutation.isPending} />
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
    {selectedEvent?.status === 'UPCOMING' && <section className="panel driver-upcoming-checklist">
      {nothingToLoad ? <p className="muted driver-no-trip-work">No items are awaiting loading.</p> : <DriverDisclosure>{checklist}{moreAllocations}</DriverDisclosure>}
    </section>}
    {selectedEvent?.status === 'ACTIVE' && <section className="panel trip-panel">
      {correctionTripId && <p className="driver-correction-banner" role="status"><strong>Correcting your latest trip</strong><span>The original will stay in the history. Enter the corrected quantities and a reason.</span></p>}
      <div className="driver-form-heading"><div><p className="eyebrow">{correctionTripId ? 'CORRECTION' : 'NEW TRIP'}</p><h2>{correctionTripId ? 'Review trip details' : 'What are you doing?'}</h2></div><div className="operation-toggle" role="group" aria-label="Trip operation">
        <button type="button" aria-pressed={operation === 'LOAD'} disabled={Boolean(correctionTripId) || tripMutation.isPending} className={operation === 'LOAD' ? 'toggle-button selected' : 'toggle-button'} onClick={() => changeOperation('LOAD')}><ArrowUpFromLine aria-hidden="true" size={16} />Load</button>
        <button type="button" aria-pressed={operation === 'UNLOAD'} disabled={Boolean(correctionTripId) || tripMutation.isPending} className={operation === 'UNLOAD' ? 'toggle-button selected' : 'toggle-button'} onClick={() => changeOperation('UNLOAD')}><ArrowDownToLine aria-hidden="true" size={16} />Unload return</button>
      </div></div>
      <form className="trip-form" aria-busy={tripMutation.isPending} noValidate={operation === 'UNLOAD'} onSubmit={submitTrip}>
        {choosingLoad && !nothingToLoad && <DriverDisclosure selectedCount={lines.length}>
          <p className="muted">Check the items on this trip and adjust the quantity for partial loads.</p>
          {checklist}
          {moreAllocations}
          {hasReleasedSelection && <p className="error-message" role="status">An allocation selected for this trip was released. <button type="button" className="text-button" onClick={() => changeForm(() => setLines((current) => current.filter((line) => itemCapacity.has(line.itemId))))}>Remove released items</button></p>}
        </DriverDisclosure>}
        {noTripWork && <p className="muted driver-no-trip-work" role="status">
          {nothingToUnload ? 'No items are left to unload.' : 'No items are left to load.'}
        </p>}
        {operation === 'UNLOAD' && outstandingQuery.isPending && <LoadingState label="Loading outstanding stock" layout="table" />}
        {operation === 'UNLOAD' && outstandingQuery.isError && <p className="error-message" role="alert">Could not load outstanding stock. <button type="button" className="text-button" onClick={() => void outstandingQuery.refetch()}>Retry outstanding stock</button></p>}
        {operation === 'UNLOAD' && outstandingQuery.isSuccess && <dl className="driver-unload-status" aria-label="Return status">
          <div><dt>Still to return</dt><dd>{returnRows.reduce((sum, row) => sum + row.remainingToReturnQuantity, 0)}</dd></div>
          <div><dt>Reported missing</dt><dd>{returnRows.reduce((sum, row) => sum + row.reportedMissingQuantity, 0)}</dd></div>
          <div><dt>Awaiting close</dt><dd>{returnRows.reduce((sum, row) => sum + row.awaitingCloseQuantity, 0)}</dd></div>
        </dl>}
        {correctionTripId && <><label>Why are you correcting this trip?<input value={correctionReason} disabled={tripMutation.isPending} maxLength={240} onChange={(event) => changeForm(() => setCorrectionReason(event.target.value))} required /></label><button type="button" className="text-button" disabled={tripMutation.isPending} onClick={() => { setCorrectionTripId(null); setCorrectionReason(''); setLines(operation === 'LOAD' ? [] : [blankLine()]); setFeedback(null); setIdempotencyKey(newIdempotencyKey()); }}>Cancel correction</button></>}
        {operation === 'UNLOAD' && !nothingToUnload && <DriverDisclosure title="Unload checklist" selectedCount={lines.filter((line) => line.itemId).length}>
          <section className="driver-unload-items" aria-label="Items on this unload">
            <div className="trip-lines-heading"><div><h2>Items on this trip</h2><p className="muted">Record returns and report missing items for admin review.</p></div>
              <button className="button button-secondary" type="button" disabled={tripMutation.isPending || lines.length >= 100}
                onClick={() => changeForm(() => setLines((current) => [...current, blankLine()]))}><Plus size={16} aria-hidden="true" />Add item</button>
            </div>
            {lines.map((line, index) => {
              const error = showUnloadErrors ? unloadErrors.get(line.rowId) : undefined;
              const errorId = `unload-${line.rowId}-error`;
              const choices = [...itemById.values()].filter((item) => item.id === line.itemId || (itemCapacity.get(item.id) ?? 0) > 0 || correctionTrip?.lines.some((oldLine) => oldLine.itemId === item.id));
              const original = correctionTrip?.lines.find((entry) => entry.itemId === line.itemId);
              const stillToReturn = !outstandingQuery.isSuccess ? undefined : correctionTrip
                ? returnRows.find((row) => row.itemId === line.itemId && row.locationId === correctionTrip.locationId)?.remainingToReturnQuantity ?? 0
                : itemCapacity.get(line.itemId) ?? 0;
              return <fieldset className="driver-unload-item" key={line.rowId}>
                <legend className="sr-only">Unload item {index + 1}</legend>
                <label className="driver-unload-item-picker">Item {index + 1}
                  <NativeSelect id={unloadFieldId(line.rowId, 'itemId')} value={line.itemId} required disabled={tripMutation.isPending}
                    aria-invalid={error?.field === 'itemId' || undefined} aria-describedby={error?.field === 'itemId' ? errorId : undefined}
                    onChange={(event) => updateLine(line.rowId, 'itemId', event.target.value)}>
                    <option value="">Choose an item</option>
                    {choices.map((item) => <option key={item.id} value={item.id}>{item.name} ({item.unit})</option>)}
                  </NativeSelect>
                </label>
                {(['quantity', 'missingQuantity'] as const).map((field) => <label key={field}>
                  {field === 'quantity' ? 'Returned intact' : 'Reported missing'}
                  <input id={unloadFieldId(line.rowId, field)} type="number" inputMode="numeric" min="0" step="1"
                    required={field === 'quantity'} disabled={tripMutation.isPending} value={line[field]}
                    aria-invalid={error?.field === field || undefined} aria-describedby={error?.field === field ? errorId : undefined}
                    onChange={(event) => updateLine(line.rowId, field, event.target.value)} />
                </label>)}
                {lines.length > 1 && <button className="button button-ghost button-icon driver-unload-remove" type="button"
                  disabled={tripMutation.isPending} aria-label={`Remove item line ${index + 1}`}
                  onClick={() => changeForm(() => setLines((current) => current.filter((entry) => entry.rowId !== line.rowId)))}>
                  <X size={17} aria-hidden="true" />
                </button>}
                {line.itemId && stillToReturn !== undefined && <p className="driver-unload-limit">
                  {stillToReturn} {correctionTripId ? 'currently ' : ''}still to return for this item
                </p>}
                {original && <p className="driver-unload-limit">
                  Original trip: {original.quantity} returned · {original.missingQuantity} reported missing
                  {original.damagedQuantity > 0 && ` · ${original.damagedQuantity} damaged`}
                </p>}
                {error && <p id={errorId} className="error-message" role="alert">{error.message}</p>}
              </fieldset>;
            })}
            {itemsQuery.hasNextPage && <button className="text-button" type="button" disabled={itemsQuery.isFetchingNextPage} onClick={() => void itemsQuery.fetchNextPage()}>Load more items</button>}
          </section>
        </DriverDisclosure>}
        {operation === 'LOAD' && !choosingLoad && <>
          <div className="trip-lines-heading"><div><h2>Items on this trip</h2><p className="muted">Choose each item once and enter a whole quantity.</p></div><button className="button button-secondary button-small" type="button" onClick={() => changeForm(() => setLines((current) => [...current, blankLine()]))} disabled={tripMutation.isPending || lines.length >= 100}><Plus aria-hidden="true" size={15} />Add item</button></div>
          {lines.map((line, index) => <div className="trip-line load-line" key={line.rowId}>
            <label>Item {index + 1}<NativeSelect value={line.itemId} disabled={tripMutation.isPending} onChange={(event) => updateLine(line.rowId, 'itemId', event.target.value)} required><option value="">Choose an item</option>{[...itemById.values()].filter((item) => item.id === line.itemId || (itemCapacity.get(item.id) ?? 0) > 0 || correctionTrip?.lines.some((oldLine) => oldLine.itemId === item.id)).map((item) => <option key={item.id} value={item.id}>{item.name} ({item.unit})</option>)}</NativeSelect>{line.itemId && <small className="muted">{itemCapacity.get(line.itemId) ?? 0} remaining in allocation</small>}</label>
            <label>Loaded quantity<input type="number" inputMode="numeric" min="1" step="1" value={line.quantity} disabled={tripMutation.isPending} onChange={(event) => updateLine(line.rowId, 'quantity', event.target.value)} required /></label>
            {lines.length > 1 && <button className="remove-line" type="button" disabled={tripMutation.isPending} aria-label={`Remove item line ${index + 1}`} onClick={() => changeForm(() => setLines((current) => current.filter((entry) => entry.rowId !== line.rowId)))}>Remove</button>}
          </div>)}
          <div className="list-more-row">{itemsQuery.hasNextPage && <button className="text-button" type="button" disabled={itemsQuery.isFetchingNextPage} onClick={() => void itemsQuery.fetchNextPage()}>Load more items</button>}{operation === 'LOAD' && moreAllocations}</div>
        </>}
        {feedback && <p className="error-message" role="status">{feedback}</p>}
        {correctionOutdated && <p className="error-message" role="status">A newer trip was recorded for this event. Cancel this correction and review the latest entry in Trip History.</p>}
        {(!noTripWork || tripMutation.isPending) && <button className="button trip-submit" type="submit" disabled={tripMutation.isPending || correctionOutdated || !lines.length || hasReleasedSelection || (!correctionTripId && (currentStock.isPending || currentStock.isError))}><Check aria-hidden="true" size={18} />{tripMutation.isPending ? 'Saving trip…' : correctionTripId ? 'Save correction' : `Record ${operation === 'LOAD' ? 'load' : 'unload'} trip`}</button>}
      </form>
    </section>}
    {eventId && <>
      <section className="panel driver-data-panel"><div className="driver-panel-title"><div><p className="eyebrow">EVENT TOTALS</p><h2>Items moved so far</h2><p className="muted">Totals across the latest 100 trips, with corrected trips counted once.</p></div></div>
        {tripsQuery.isError ? <p className="error-message" role="alert">Could not load event totals: {tripsQuery.error.message}</p> : tripsQuery.isLoading ? <LoadingState label="Loading event totals" layout="cards" className="driver-total-grid" /> : totals.size === 0 ? <div className="driver-empty"><strong>No stock trips yet</strong><span>Totals appear after any assigned driver records a load or return.</span></div> : <div className="driver-total-grid">{[...totals].map(([itemId, total]) => <article className="driver-total-card" key={itemId}><strong>{itemById.get(itemId)?.name ?? itemId}</strong><div><span><b>{total.loaded}</b> loaded</span><span><b>{total.returned}</b> returned</span>{(total.damaged > 0 || total.missing > 0) && <span className="driver-total-notes">{total.damaged > 0 && <>{total.damaged} damaged</>}{total.damaged > 0 && total.missing > 0 && " · "}{total.missing > 0 && <>{total.missing} reported missing</>}</span>}</div></article>)}</div>}
      </section>
      <section className="panel driver-data-panel" aria-label="Trip history">
        <DriverDisclosure title="Trip history" icon={History}>
        <p className="muted">Latest 100 trips, including returned items and corrections.</p>
        {tripsQuery.isError ? <ErrorState title="Could not load trip history" message={tripsQuery.error.message} onRetry={() => void tripsQuery.refetch()} retrying={tripsQuery.isFetching} /> : tripsQuery.isLoading ? <LoadingState label="Loading trip history" /> : tripPage.length === 0 ? <div className="driver-empty"><strong>Nothing recorded yet</strong><span>Once a trip is saved, you’ll see its items and quantities here.</span></div> : <div className="event-trip-list">{tripPage.map((trip, index) => <EventTripEntry
          key={trip.id} trip={trip} dateLabel={driverDateTime.format(new Date(trip.createdAt))}
          itemName={(id) => itemById.get(id)?.name ?? id}>
          {selectedEvent?.status === 'ACTIVE' && index === 0 && trip.actorClerkUserId === userId && !correctionTripId && !tripMutation.isPending &&
            <button type="button" className="button button-secondary driver-correct-trip" disabled={tripsQuery.isFetching} onClick={() => void beginCorrection(trip)}>
              <Pencil size={16} aria-hidden="true" />Correct this trip
            </button>}
        </EventTripEntry>)}</div>}
        </DriverDisclosure>
      </section>
    </>}
  </div>;
}
