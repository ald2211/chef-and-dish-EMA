import { useMemo, useState } from 'react';
import { useAuth } from '@clerk/react';
import { CalendarPlus } from 'lucide-react';
import { toast } from 'sonner';
import { ErrorState, LoadingState } from '../../shared/components/data-state.js';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { apiRequest, apiRequestNoContent, eventAuditResponseSchema, eventSchema, eventStockLinesSchema, itemPageSchema } from '../../shared/api.js';
import { Modal } from '../../shared/components/modal.js';
import { AdminEventReconciliation } from './inventory.js';
import { AdminEventStockAllocation } from './event-stock-allocation.js';
import { AdminEventInvoices } from './billing.js';

const statusSchema = z.enum(['UPCOMING', 'ACTIVE', 'CLOSED']);
const formSchema = z.object({ name: z.string().trim().min(1).max(160), startsAt: z.string().min(1), location: z.string().trim().min(1).max(240), status: statusSchema }).strict();
const pageSchema = z.object({ data: z.array(z.object({ id: z.string(), name: z.string(), startsAt: z.string(), location: z.string(), status: statusSchema, assignedDriverClerkUserIds: z.array(z.string()) })), pagination: z.object({ nextCursor: z.string().nullable() }) });
const eventResponseSchema = z.object({ data: eventSchema });
const driversSchema = z.object({ data: z.array(z.object({ clerkUserId: z.string(), displayName: z.string(), emailAddress: z.string().nullable() })) });
const labels = { UPCOMING: 'Upcoming', ACTIVE: 'Active', CLOSED: 'Closed' };
const dateTime = (value: string) => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
function tokenOrThrow(token: string | null): string { if (!token) throw new Error('Your session expired. Please sign in again.'); return token; }
function localDateTime(value?: string): string { if (!value) return ''; const date = new Date(value); const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000); return local.toISOString().slice(0, 16); }

export function AdminEvents() {
  const { getToken } = useAuth();
  const client = useQueryClient();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('ALL');
  const [modal, setModal] = useState<'create' | 'edit' | 'delete' | null>(null);
  const [selected, setSelected] = useState<z.infer<typeof pageSchema>['data'][number] | null>(null);
  const [openedEvent, setOpenedEvent] = useState<z.infer<typeof pageSchema>['data'][number] | null>(null);
  const [formError, setFormError] = useState('');
  const [searchKey, setSearchKey] = useState('');
  const [statusKey, setStatusKey] = useState('ALL');
  const query = useInfiniteQuery({
    queryKey: ['events', 'manage', searchKey, statusKey],
    initialPageParam: '',
    queryFn: async ({ pageParam }) => { const params = new URLSearchParams({ limit: '50' }); if (searchKey) params.set('search', searchKey); if (statusKey !== 'ALL') params.set('status', statusKey); if (pageParam) params.set('after', pageParam); return apiRequest(`/events/manage?${params}`, tokenOrThrow(await getToken()), pageSchema); },
    getNextPageParam: (lastPage) => lastPage.pagination.nextCursor ?? undefined
  });
  const driversQuery = useQuery({ queryKey: ['drivers'], queryFn: async () => apiRequest('/drivers', tokenOrThrow(await getToken()), driversSchema) });
  const save = useMutation({
    mutationFn: async (form: z.infer<typeof formSchema>) => {
      const body = { ...form, startsAt: new Date(form.startsAt).toISOString() };
      if (selected) return apiRequest(`/events/${selected.id}`, tokenOrThrow(await getToken()), z.object({ data: z.unknown() }), { method: 'PATCH', body: JSON.stringify(body) });
      return apiRequest('/events', tokenOrThrow(await getToken()), z.object({ data: z.unknown() }), { method: 'POST', body: JSON.stringify(body) });
    },
    onSuccess: async () => { setModal(null); setSelected(null); toast.success(selected ? 'Event updated.' : 'Event created.'); await client.invalidateQueries({ queryKey: ['events'] }); }
  });
  const remove = useMutation({ mutationFn: async () => { if (!selected) return; await apiRequestNoContent(`/events/${selected.id}`, tokenOrThrow(await getToken()), { method: 'DELETE' }); }, onSuccess: async () => { setModal(null); toast.success('Event deleted.'); setSelected(null); await client.invalidateQueries({ queryKey: ['events'] }); } });
  const assign = useMutation({ mutationFn: async ({ eventId, clerkUserId }: { eventId: string; clerkUserId: string }) => apiRequestNoContent(`/events/${eventId}/drivers`, tokenOrThrow(await getToken()), { method: 'POST', body: JSON.stringify({ clerkUserId }) }), onSuccess: async (_result, { eventId, clerkUserId }) => { toast.success('Driver assigned.'); setOpenedEvent((current) => current?.id === eventId ? { ...current, assignedDriverClerkUserIds: [...new Set([...current.assignedDriverClerkUserIds, clerkUserId])] } : current); await client.invalidateQueries({ queryKey: ['events'] }); } });
  const changeStatus = useMutation({
    mutationFn: async ({ event, status }: { event: z.infer<typeof pageSchema>['data'][number]; status: 'ACTIVE' | 'CLOSED' }) => apiRequest(
      `/events/${event.id}`, tokenOrThrow(await getToken()), eventResponseSchema,
      { method: 'PATCH', body: JSON.stringify({ name: event.name, startsAt: event.startsAt, location: event.location, status }) }
    ),
    onSuccess: async ({ data }, { event, status }) => {
      setOpenedEvent((current) => current?.id === data.id ? data : current);
      toast.success(`Event ${status === 'ACTIVE' ? 'started' : 'closed'}.`);
      await Promise.all([
        client.invalidateQueries({ queryKey: ['events'] }),
        client.invalidateQueries({ queryKey: ['inventory', 'outstanding', event.id] }),
        client.invalidateQueries({ queryKey: ['inventory', 'stock-summary'] }),
        client.invalidateQueries({ queryKey: ['inventory', 'balances'] }),
        client.invalidateQueries({ queryKey: ['inventory', 'movements'] }),
        client.invalidateQueries({ queryKey: ['reports', 'event-audit', event.id] }),
        client.invalidateQueries({ queryKey: ['reports', 'overview'] })
      ]);
    }
  });
  const events = query.data?.pages.flatMap((page) => page.data) ?? [];
  const driverNames = useMemo(() => new Map((driversQuery.data?.data ?? []).map((driver) => [driver.clerkUserId, driver.displayName])), [driversQuery.data]);
  function applyFilters() { setSearchKey(search.trim()); setStatusKey(status); }
  function submit(formData: FormData) { const parsed = formSchema.safeParse({ name: formData.get('name'), startsAt: formData.get('startsAt'), location: formData.get('location'), status: formData.get('status') }); if (!parsed.success) { setFormError('Enter a name, date, and location.'); return; } setFormError(''); save.mutate(parsed.data); }
  if (openedEvent) return <EventDetails
    event={openedEvent}
    driverNames={driverNames}
    drivers={driversQuery.data?.data ?? []}
    assigning={assign.isPending}
    assignmentError={assign.isError ? assign.error.message : undefined}
    onAssign={(clerkUserId) => assign.mutate({ eventId: openedEvent.id, clerkUserId })}
    onEventUpdated={(event) => setOpenedEvent((current) => current?.id === event.id && current.status === 'UPCOMING' ? event : current)}
    statusChanging={changeStatus.isPending}
    statusError={changeStatus.isError ? changeStatus.error.message : undefined}
    onChangeStatus={(status) => changeStatus.mutate({ event: openedEvent, status })}
    onBack={() => { setOpenedEvent(null); changeStatus.reset(); assign.reset(); }}
    onEdit={() => { setOpenedEvent(null); setSelected(openedEvent); setFormError(''); save.reset(); setModal('edit'); }}
  />;
  return <div className="dashboard-grid">
    <section className="section-heading"><div><p className="eyebrow">SCHEDULING</p><h1>Events</h1><p className="muted">Create events, assign drivers, and manage their status.</p></div><button className="button" type="button" onClick={() => { setSelected(null); setFormError(''); save.reset(); setModal('create'); }}><CalendarPlus aria-hidden="true" size={17} />Add event</button></section>
    <section className="panel"><div className="event-filters"><label>Search events<input type="search" value={search} onChange={(event) => setSearch(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') applyFilters(); }} placeholder="Event name or location" /></label><label>Status<select value={status} onChange={(event) => setStatus(event.target.value)}><option value="ALL">All statuses</option>{statusSchema.options.map((value) => <option key={value} value={value}>{labels[value]}</option>)}</select></label><button className="button button-secondary" type="button" onClick={applyFilters}>Apply</button></div>
      {query.isPending ? <LoadingState label="Loading events" layout="cards" className="managed-event-list" /> : query.isError ? <ErrorState title="Could not load events" message={query.error.message} onRetry={() => void query.refetch()} retrying={query.isFetching} /> : events.length === 0 ? <div className="empty-state"><h2>No events found</h2><p className="muted">Try another search or add your first event.</p></div> : <div className="managed-event-list">{events.map((event) => <EventCard key={event.id} event={event} driverNames={driverNames} drivers={driversQuery.data?.data ?? []} assigning={assign.isPending} onAssign={(clerkUserId) => assign.mutate({ eventId: event.id, clerkUserId })} onOpen={() => setOpenedEvent(event)} onEdit={() => { setSelected(event); setFormError(''); save.reset(); setModal('edit'); }} onDelete={() => { setSelected(event); setModal('delete'); }} />)}</div>}
      {query.hasNextPage && <button className="button button-secondary" type="button" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>{query.isFetchingNextPage ? 'Loading…' : 'Load more'}</button>}
    </section>
    {assign.isError && <p className="error-message">{assign.error.message}</p>}
    {(modal === 'create' || modal === 'edit') && <Modal title={modal === 'create' ? 'Add event' : 'Edit event'} onClose={() => { setModal(null); setSelected(null); }}><form action={submit} className="event-modal-form"><label>Event name<input name="name" maxLength={160} required defaultValue={selected?.name ?? ''} placeholder="Weekend catering" /></label><label>Starts at<input name="startsAt" type="datetime-local" required defaultValue={localDateTime(selected?.startsAt)} /></label><label>Location<input name="location" maxLength={240} required defaultValue={selected?.location ?? ''} placeholder="Venue or address" /></label><input type="hidden" name="status" value={selected?.status ?? 'UPCOMING'} />{(formError || save.isError) && <p className="error-message" role="alert">{formError || save.error?.message}</p>}<div className="modal-actions"><button className="button button-secondary" type="button" onClick={() => setModal(null)}>Cancel</button><button className="button" disabled={save.isPending}>{save.isPending ? 'Saving…' : 'Save event'}</button></div></form></Modal>}
    {modal === 'delete' && selected && <Modal title="Delete event?" onClose={() => setModal(null)}><p>Delete <strong>{selected.name}</strong>? This cannot be undone. Events with stock, invoice, or payroll history cannot be deleted.</p>{remove.isError && <p className="error-message">{remove.error.message}</p>}<div className="modal-actions"><button className="button button-secondary" type="button" onClick={() => setModal(null)}>Cancel</button><button className="button button-danger" type="button" disabled={remove.isPending} onClick={() => remove.mutate()}>{remove.isPending ? 'Deleting…' : 'Delete event'}</button></div></Modal>}
  </div>;
}

function EventDetails({ event, driverNames, drivers, assigning, assignmentError, onAssign, onEventUpdated, statusChanging, statusError, onChangeStatus, onBack, onEdit }: { event: z.infer<typeof pageSchema>['data'][number]; driverNames: Map<string, string>; drivers: z.infer<typeof driversSchema>['data']; assigning: boolean; assignmentError: string | undefined; onAssign: (clerkUserId: string) => void; onEventUpdated: (event: z.infer<typeof eventSchema>) => void; statusChanging: boolean; statusError: string | undefined; onChangeStatus: (status: 'ACTIVE' | 'CLOSED') => void; onBack: () => void; onEdit: () => void }) {
  const needsDriver = event.status === 'UPCOMING' && event.assignedDriverClerkUserIds.length === 0;
  const { getToken } = useAuth();
  const [tab, setTab] = useState<'overview' | 'allocation' | 'activity' | 'drivers' | 'invoices' | 'reconciliation'>('overview');
  const [confirmClose, setConfirmClose] = useState(false);
  const auditQuery = useQuery({
    queryKey: ['reports', 'event-audit', event.id, 'details'],
    refetchInterval: event.status === 'ACTIVE' && (tab === 'overview' || tab === 'activity') ? 15_000 : false,
    queryFn: async () => apiRequest(`/reports/events/${event.id}/audit?limit=100`, tokenOrThrow(await getToken()), eventAuditResponseSchema)
  });
  const itemsQuery = useQuery({ queryKey: ['inventory', 'items', 'event-details'], queryFn: async () => apiRequest('/inventory/items?limit=100', tokenOrThrow(await getToken()), itemPageSchema) });
  const outstandingQuery = useQuery({
    queryKey: ['inventory', 'outstanding', event.id],
    refetchInterval: event.status === 'ACTIVE' ? 15_000 : false,
    queryFn: async () => apiRequest(`/inventory/events/${event.id}/outstanding`, tokenOrThrow(await getToken()), eventStockLinesSchema)
  });
  const audit = auditQuery.data?.data;
  const names = new Map((itemsQuery.data?.data ?? []).map((item) => [item.id, item.name]));
  const trips = audit?.stock.trips.data ?? [];
  const correctedTrips = new Set(trips.flatMap((trip) => trip.correctsTripId ? [trip.correctsTripId] : []));
  const emptyTotals = { loaded: 0, returned: 0, awaitingClose: 0, reportedMissing: 0, confirmedMissing: 0, stillToReturn: 0 };
  const itemTotals = new Map<string, typeof emptyTotals>();
  for (const trip of trips.filter((entry) => !correctedTrips.has(entry.id))) for (const line of trip.lines) {
    const total = itemTotals.get(line.itemId) ?? { ...emptyTotals };
    if (trip.operation === 'LOAD') total.loaded += line.quantity;
    else total.returned += line.quantity;
    itemTotals.set(line.itemId, total);
  }
  for (const line of audit?.stock.reconciliation?.lines ?? []) {
    const total = itemTotals.get(line.itemId) ?? { ...emptyTotals };
    total.confirmedMissing += line.missingQuantity;
    itemTotals.set(line.itemId, total);
  }
  for (const line of outstandingQuery.data?.data ?? []) {
    const total = itemTotals.get(line.itemId) ?? { ...emptyTotals };
    total.stillToReturn += line.remainingToReturnQuantity;
    total.reportedMissing += line.reportedMissingQuantity;
    total.awaitingClose += line.awaitingCloseQuantity;
    itemTotals.set(line.itemId, total);
  }
  const stockProgress = [...itemTotals.values()];
  return <div className="dashboard-grid event-detail-page">
    <section className="event-detail-hero"><button type="button" className="driver-back-link" onClick={onBack}>← All events</button><div className="event-detail-title"><div><span className={`status-badge ${event.status.toLowerCase()}`}>{labels[event.status]}</span><h1>{event.name}</h1><p className="muted">{dateTime(event.startsAt)} · {event.location}</p></div><div className="managed-event-actions"><button className="button button-secondary" type="button" onClick={onEdit}>Edit event</button>{event.status === 'UPCOMING' && <button className="button" type="button" disabled={statusChanging || needsDriver} aria-describedby={needsDriver ? 'event-activation-driver-guidance' : undefined} onClick={() => onChangeStatus('ACTIVE')}>{statusChanging ? 'Starting…' : 'Make active'}</button>}{event.status === 'ACTIVE' && <button className="button button-danger" type="button" disabled={statusChanging || auditQuery.isPending || !audit?.stock.reconciliation} title={audit?.stock.reconciliation ? "Closeout is finalized; this event can be closed." : "Finalize reconciliation to enable closing."} onClick={() => setConfirmClose(true)}>{statusChanging ? 'Closing…' : 'Close event'}</button>}</div></div><p className="event-detail-drivers">Assigned drivers: {event.assignedDriverClerkUserIds.length ? event.assignedDriverClerkUserIds.map((id) => driverNames.get(id) ?? id).join(', ') : 'None'}</p>{needsDriver && <p id="event-activation-driver-guidance" className="muted">Assign at least one driver in the Drivers tab to make this event active.</p>}{statusError && <p className="error-message" role="alert">{statusError}</p>}{event.status === 'ACTIVE' && (auditQuery.isError ? <p className="error-message">Could not verify event closeout: {auditQuery.error.message}</p> : !auditQuery.isPending && !audit?.stock.reconciliation && <p className="muted">Close event becomes available after you finalize reconciliation in the Reconciliation tab.</p>)}</section>
    <nav className="event-detail-tabs" aria-label="Event details sections"><button type="button" className={tab === 'overview' ? 'selected' : ''} onClick={() => setTab('overview')}>Overview</button><button type="button" className={tab === 'allocation' ? 'selected' : ''} onClick={() => setTab('allocation')}>Stock allocation</button><button type="button" className={tab === 'activity' ? 'selected' : ''} onClick={() => setTab('activity')}>Driver activity</button><button type="button" className={tab === 'drivers' ? 'selected' : ''} onClick={() => setTab('drivers')}>Drivers</button><button type="button" className={tab === 'invoices' ? 'selected' : ''} onClick={() => setTab('invoices')}>Invoices</button><button type="button" className={tab === 'reconciliation' ? 'selected' : ''} onClick={() => setTab('reconciliation')}>Reconciliation</button></nav>
    {tab === 'allocation' && <AdminEventStockAllocation key={event.id} eventId={event.id} eventName={event.name} eventStartsAt={event.startsAt} readOnly={event.status === 'CLOSED' || Boolean(audit?.stock.reconciliation)} />}
    {tab === 'overview' && <>
      <section className="metric-grid event-detail-metrics">
        <Metric label="Items loaded" value={String(stockProgress.reduce((sum, total) => sum + total.loaded, 0))} detail="Units sent out with drivers" />
        <Metric label="Still to return" value={outstandingQuery.isSuccess ? String(stockProgress.reduce((sum, total) => sum + total.stillToReturn, 0)) : '—'} detail={outstandingQuery.isSuccess ? `${stockProgress.reduce((sum, total) => sum + total.reportedMissing, 0)} reported missing` : 'Waiting for stock status'} />
        <Metric label="Returns awaiting close" value={outstandingQuery.isSuccess ? String(stockProgress.reduce((sum, total) => sum + total.awaitingClose, 0)) : '—'} detail="Available after event close" />
        <Metric label="Closeout" value={event.status === 'CLOSED' ? 'Closed' : audit?.stock.reconciliation ? 'Finalized' : 'Open'} detail={audit?.stock.reconciliation ? dateTime(audit.stock.reconciliation.createdAt) : 'Review after driver returns'} />
      </section>
      <section className="panel"><div className="panel-heading"><div><p className="eyebrow">EVENT STOCK SUMMARY</p><h2>Items used for this event</h2><p className="muted">Totals update as drivers record loads and returns.</p></div></div>
        {auditQuery.isPending || outstandingQuery.isPending ? <LoadingState label="Loading event stock" layout="table" /> : auditQuery.isError || outstandingQuery.isError ? <p className="error-message" role="alert">{auditQuery.error?.message ?? outstandingQuery.error?.message}</p> : itemTotals.size === 0 ? <p className="muted">No items have been recorded for this event yet.</p> : <div className="inventory-table-wrap"><table className="inventory-table"><thead><tr><th>Item</th><th>Loaded</th><th>Returned</th><th>Awaiting close</th><th>Reported missing</th><th>Confirmed missing</th><th>Still to return</th></tr></thead><tbody>{[...itemTotals].map(([itemId, total]) => <tr key={itemId}><th scope="row">{names.get(itemId) ?? itemId}</th><td>{total.loaded}</td><td>{total.returned}</td><td>{total.awaitingClose}</td><td>{total.reportedMissing}</td><td>{total.confirmedMissing}</td><td>{total.stillToReturn}</td></tr>)}</tbody></table></div>}
      </section>
    </>}
    {tab === 'activity' && <section className="panel"><div className="panel-heading"><div><p className="eyebrow">DRIVER ACTIVITY</p><h2>Loads and returns</h2><p className="muted">Driver updates and corrections recorded for this event.</p></div></div>
      {auditQuery.isPending ? <LoadingState label="Loading event history" /> : auditQuery.isError ? <p className="error-message" role="alert">{auditQuery.error.message}</p> : !trips.length ? <p className="muted">No trips recorded for this event yet.</p> : <div className="driver-history-list">{[...trips].reverse().map((trip) => <article className="driver-history-card" key={trip.id}><span className={`driver-history-icon ${trip.operation.toLowerCase()}`}>{trip.operation === 'LOAD' ? '↑' : '↓'}</span><div className="driver-history-content"><div className="driver-history-heading"><div><strong>{trip.operation === 'LOAD' ? 'Loaded items' : 'Returned items'}</strong>{trip.correctsTripId && <span className="driver-correction-tag">Correction</span>}</div><time>{dateTime(trip.createdAt)}</time></div><p className="muted">Recorded by {trip.actorDisplayName ?? 'Name unavailable'}</p><ul>{trip.lines.map((line) => <li key={line.itemId}><span>{names.get(line.itemId) ?? line.itemId}</span><strong>{trip.operation === 'LOAD' ? `${line.quantity} loaded` : `${line.quantity} returned`}</strong>{line.damagedQuantity > 0 && <small>{line.damagedQuantity} damaged {trip.damageApprovalStatus === 'PENDING' ? 'reported - awaiting admin review' : 'approved'}</small>}{line.missingQuantity > 0 && <small>{line.missingQuantity} reported missing</small>}</li>)}</ul>{trip.correctionReason && <p className="driver-history-reason">Correction reason: {trip.correctionReason}</p>}</div></article>)}</div>}
    </section>}
    {tab === 'drivers' && <EventDriverAssignments event={event} driverNames={driverNames} drivers={drivers} assigning={assigning} error={assignmentError} onAssign={onAssign} onEventUpdated={onEventUpdated} />}
    {tab === 'invoices' && <AdminEventInvoices eventId={event.id} eventName={event.name} />}
    {tab === 'reconciliation' && <AdminEventReconciliation key={event.id} eventId={event.id} finalized={Boolean(audit?.stock.reconciliation)} />}
    {confirmClose && <Modal title="Close this event?" onClose={() => setConfirmClose(false)}><p>Closing releases returned items into available stock and ends driver trip recording.</p><div className="modal-actions"><button className="button button-secondary" type="button" onClick={() => setConfirmClose(false)}>Keep active</button><button className="button button-danger" type="button" disabled={statusChanging} onClick={() => { setConfirmClose(false); onChangeStatus('CLOSED'); }}>Close event</button></div></Modal>}
  </div>;
}

function EventCard({ event, driverNames, drivers, assigning, onAssign, onOpen, onEdit, onDelete }: { event: z.infer<typeof pageSchema>['data'][number]; driverNames: Map<string, string>; drivers: z.infer<typeof driversSchema>['data']; assigning: boolean; onAssign: (id: string) => void; onOpen: () => void; onEdit: () => void; onDelete: () => void }) {
  const [query, setQuery] = useState(''); const [driverId, setDriverId] = useState('');
  const assigned = new Set(event.assignedDriverClerkUserIds);
  const choices = drivers.filter((driver) => !assigned.has(driver.clerkUserId) && `${driver.displayName} ${driver.emailAddress ?? ''}`.toLowerCase().includes(query.toLowerCase()));
  return <article className="managed-event-card"><div className="managed-event-heading"><div><span className={`status-badge ${event.status.toLowerCase()}`}>{labels[event.status]}</span><h2>{event.name}</h2><p className="muted">{dateTime(event.startsAt)} · {event.location}</p></div><div className="managed-event-actions"><button className="button button-secondary button-small" type="button" onClick={onEdit}>Edit</button><button className="button button-danger button-small" type="button" onClick={onDelete}>Delete</button></div></div><p className="small-copy">{event.assignedDriverClerkUserIds.length ? `Drivers: ${event.assignedDriverClerkUserIds.map((id) => driverNames.get(id) ?? id).join(', ')}` : 'No drivers assigned'}</p><button className="button event-open-button" type="button" onClick={onOpen}>Open event <span aria-hidden="true">→</span></button>{event.status !== 'CLOSED' && <form className="event-assign-form" onSubmit={(e) => { e.preventDefault(); if (driverId) onAssign(driverId); }}><label>Search drivers<input type="search" value={query} onChange={(e) => { setQuery(e.target.value); setDriverId(''); }} placeholder="Name or email" /></label><label>Driver<select value={driverId} onChange={(e) => setDriverId(e.target.value)}><option value="">Select driver</option>{choices.map((driver) => <option key={driver.clerkUserId} value={driver.clerkUserId}>{driver.displayName}{driver.emailAddress ? ` · ${driver.emailAddress}` : ''}</option>)}</select></label><button className="button button-small" disabled={!driverId || assigning}>Assign</button></form>}</article>;
}

function EventDriverAssignments({ event, driverNames, drivers, assigning, error, onAssign, onEventUpdated }: {
  event: z.infer<typeof eventSchema>;
  driverNames: Map<string, string>;
  drivers: z.infer<typeof driversSchema>['data'];
  assigning: boolean;
  error: string | undefined;
  onAssign: (clerkUserId: string) => void;
  onEventUpdated: (event: z.infer<typeof eventSchema>) => void;
}) {
  const { getToken } = useAuth();
  const client = useQueryClient();
  const [search, setSearch] = useState('');
  const [driverId, setDriverId] = useState('');
  const [driverToRemove, setDriverToRemove] = useState<string | null>(null);
  const removeDriver = useMutation({
    mutationFn: async (clerkUserId: string) => apiRequest(
      `/events/${event.id}/drivers/${encodeURIComponent(clerkUserId)}`,
      tokenOrThrow(await getToken()), eventResponseSchema, { method: 'DELETE' }
    ),
    onSuccess: async ({ data }) => {
      onEventUpdated(data);
      await client.invalidateQueries({ queryKey: ['events'] });
      setDriverToRemove(null);
      toast.success('Driver removed.');
    }
  });
  const closeRemoval = () => { if (!removeDriver.isPending) setDriverToRemove(null); };
  const assigned = new Set(event.assignedDriverClerkUserIds);
  const choices = drivers.filter((driver) => !assigned.has(driver.clerkUserId) && `${driver.displayName} ${driver.emailAddress ?? ''}`.toLowerCase().includes(search.trim().toLowerCase()));
  return <section className="panel">
    <div className="panel-heading"><div><p className="eyebrow">EVENT DRIVERS</p><h2>Assigned drivers</h2><p className="muted">Assign drivers here; each assigned driver can see this event in their driver app.</p></div></div>
    {event.assignedDriverClerkUserIds.length ? <ul className="event-driver-list">
      {event.assignedDriverClerkUserIds.map((id) => {
        const name = driverNames.get(id) ?? id;
        return <li key={id}><span>{name}</span>{event.status === 'UPCOMING'
          ? <button className="button button-danger button-small" type="button" aria-label={`Remove ${name}`} disabled={assigning || removeDriver.isPending} onClick={() => { removeDriver.reset(); setDriverToRemove(id); }}>Remove</button>
          : <span className="status-badge active">Assigned</span>}
        </li>;
      })}
    </ul> : <p className="muted">No drivers are assigned to this event yet.</p>}
    {driverToRemove && <Modal title="Remove this driver?" onClose={closeRemoval}>
      <p>{driverNames.get(driverToRemove) ?? driverToRemove} will lose access to this event.</p>
      {removeDriver.isError && <p className="error-message" role="alert">{removeDriver.error.message}</p>}
      <div className="modal-actions">
        <button className="button button-secondary" type="button" disabled={removeDriver.isPending} onClick={closeRemoval}>Cancel</button>
        <button className="button button-danger" type="button" disabled={event.status !== 'UPCOMING' || removeDriver.isPending} onClick={() => removeDriver.mutate(driverToRemove)}>{removeDriver.isPending ? 'Removing…' : 'Remove driver'}</button>
      </div>
    </Modal>}
    {event.status === 'CLOSED' ? <p className="muted">This event is closed, so driver assignments can no longer be changed.</p> : <form className="event-assign-form event-detail-assign-form" onSubmit={(submitEvent) => { submitEvent.preventDefault(); if (driverId) { onAssign(driverId); setDriverId(''); setSearch(''); } }}>
      <label>Search drivers<input type="search" value={search} onChange={(changeEvent) => { setSearch(changeEvent.target.value); setDriverId(''); }} placeholder="Name or email" /></label>
      <label>Driver<select value={driverId} onChange={(changeEvent) => setDriverId(changeEvent.target.value)} required><option value="">Select driver</option>{choices.map((driver) => <option key={driver.clerkUserId} value={driver.clerkUserId}>{driver.displayName}{driver.emailAddress ? ` · ${driver.emailAddress}` : ''}</option>)}</select></label>
      <button className="button button-small" type="submit" disabled={!driverId || assigning || removeDriver.isPending}>{assigning ? 'Assigning…' : 'Assign driver'}</button>
      {drivers.length === 0 && <p className="muted">No driver accounts are available. Add or enable a driver in User Management first.</p>}
      {error && <p className="error-message" role="alert">{error}</p>}
    </form>}
  </section>;
}

function Metric({ label, value, detail }: { label: string; value: string; detail: string }) { return <article className="metric-card"><p className="metric-label">{label}</p><p className="metric-value">{value}</p><p className="metric-detail">{detail}</p></article>; }
