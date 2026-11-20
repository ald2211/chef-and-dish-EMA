import { useMemo, useState } from 'react';
import { useAuth } from '@clerk/react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { apiRequest, apiRequestNoContent, eventAuditResponseSchema, itemPageSchema } from '../../shared/api.js';
import { Modal } from '../../shared/components/modal.js';
import { AdminInventory } from './inventory.js';

const statusSchema = z.enum(['UPCOMING', 'ACTIVE', 'CLOSED']);
const formSchema = z.object({ name: z.string().trim().min(1).max(160), startsAt: z.string().min(1), location: z.string().trim().min(1).max(240), status: statusSchema }).strict();
const pageSchema = z.object({ data: z.array(z.object({ id: z.string(), name: z.string(), startsAt: z.string(), location: z.string(), status: statusSchema, assignedDriverClerkUserIds: z.array(z.string()) })), pagination: z.object({ nextCursor: z.string().nullable() }) });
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
  const [feedback, setFeedback] = useState('');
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
    onSuccess: async () => { setModal(null); setSelected(null); setFeedback(selected ? 'Event updated.' : 'Event created.'); await client.invalidateQueries({ queryKey: ['events'] }); }
  });
  const remove = useMutation({ mutationFn: async () => { if (!selected) return; await apiRequestNoContent(`/events/${selected.id}`, tokenOrThrow(await getToken()), { method: 'DELETE' }); }, onSuccess: async () => { setModal(null); setFeedback('Event deleted.'); setSelected(null); await client.invalidateQueries({ queryKey: ['events'] }); } });
  const assign = useMutation({ mutationFn: async ({ eventId, clerkUserId }: { eventId: string; clerkUserId: string }) => apiRequestNoContent(`/events/${eventId}/drivers`, tokenOrThrow(await getToken()), { method: 'POST', body: JSON.stringify({ clerkUserId }) }), onSuccess: async () => { setFeedback('Driver assigned.'); await client.invalidateQueries({ queryKey: ['events'] }); } });
  const events = query.data?.pages.flatMap((page) => page.data) ?? [];
  const driverNames = useMemo(() => new Map((driversQuery.data?.data ?? []).map((driver) => [driver.clerkUserId, driver.displayName])), [driversQuery.data]);
  function applyFilters() { setSearchKey(search.trim()); setStatusKey(status); }
  function submit(formData: FormData) { const parsed = formSchema.safeParse({ name: formData.get('name'), startsAt: formData.get('startsAt'), location: formData.get('location'), status: formData.get('status') }); if (!parsed.success) { setFeedback('Enter a name, date, and location.'); return; } save.mutate(parsed.data); }
  if (openedEvent) return <EventDetails event={openedEvent} driverNames={driverNames} onBack={() => setOpenedEvent(null)} onEdit={() => { setOpenedEvent(null); setSelected(openedEvent); setModal('edit'); }} />;
  return <div className="dashboard-grid">
    <section className="section-heading"><div><p className="eyebrow">SCHEDULING</p><h1>Events</h1><p className="muted">Create events, assign drivers, and manage their status.</p></div><button className="button" type="button" onClick={() => { setSelected(null); setModal('create'); }}>Add event</button></section>
    {feedback && <p className="success-message" role="status">{feedback}</p>}
    <section className="panel"><div className="event-filters"><label>Search events<input type="search" value={search} onChange={(event) => setSearch(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') applyFilters(); }} placeholder="Event name or location" /></label><label>Status<select value={status} onChange={(event) => setStatus(event.target.value)}><option value="ALL">All statuses</option>{statusSchema.options.map((value) => <option key={value} value={value}>{labels[value]}</option>)}</select></label><button className="button button-secondary" type="button" onClick={applyFilters}>Apply</button></div>
      {query.isPending ? <p className="muted">Loading events…</p> : query.isError ? <p className="error-message">{query.error.message}</p> : events.length === 0 ? <div className="empty-state"><h2>No events found</h2><p className="muted">Try another search or add your first event.</p></div> : <div className="managed-event-list">{events.map((event) => <EventCard key={event.id} event={event} driverNames={driverNames} drivers={driversQuery.data?.data ?? []} assigning={assign.isPending} onAssign={(clerkUserId) => assign.mutate({ eventId: event.id, clerkUserId })} onOpen={() => setOpenedEvent(event)} onEdit={() => { setSelected(event); setModal('edit'); }} onDelete={() => { setSelected(event); setModal('delete'); }} />)}</div>}
      {query.hasNextPage && <button className="button button-secondary" type="button" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>{query.isFetchingNextPage ? 'Loading…' : 'Load more'}</button>}
    </section>
    {assign.isError && <p className="error-message">{assign.error.message}</p>}
    {(modal === 'create' || modal === 'edit') && <Modal title={modal === 'create' ? 'Add event' : 'Edit event'} onClose={() => { setModal(null); setSelected(null); }}><form action={submit} className="event-modal-form"><label>Event name<input name="name" maxLength={160} required defaultValue={selected?.name ?? ''} placeholder="Weekend catering" /></label><label>Starts at<input name="startsAt" type="datetime-local" required defaultValue={localDateTime(selected?.startsAt)} /></label><label>Location<input name="location" maxLength={240} required defaultValue={selected?.location ?? ''} placeholder="Venue or address" /></label><label>Status<select name="status" defaultValue={selected?.status ?? 'UPCOMING'}>{statusSchema.options.map((value) => <option key={value} value={value}>{labels[value]}</option>)}</select></label>{save.isError && <p className="error-message">{save.error.message}</p>}<div className="modal-actions"><button className="button button-secondary" type="button" onClick={() => setModal(null)}>Cancel</button><button className="button" disabled={save.isPending}>{save.isPending ? 'Saving…' : 'Save event'}</button></div></form></Modal>}
    {modal === 'delete' && selected && <Modal title="Delete event?" onClose={() => setModal(null)}><p>Delete <strong>{selected.name}</strong>? This cannot be undone. Events with stock, invoice, or payroll history cannot be deleted.</p>{remove.isError && <p className="error-message">{remove.error.message}</p>}<div className="modal-actions"><button className="button button-secondary" type="button" onClick={() => setModal(null)}>Cancel</button><button className="button button-danger" type="button" disabled={remove.isPending} onClick={() => remove.mutate()}>{remove.isPending ? 'Deleting…' : 'Delete event'}</button></div></Modal>}
  </div>;
}

function EventDetails({ event, driverNames, onBack, onEdit }: { event: z.infer<typeof pageSchema>['data'][number]; driverNames: Map<string, string>; onBack: () => void; onEdit: () => void }) {
  const { getToken } = useAuth();
  const [tab, setTab] = useState<'activity' | 'stock'>('activity');
  const auditQuery = useQuery({
    queryKey: ['reports', 'event-audit', event.id, 'details'],
    queryFn: async () => apiRequest(`/reports/events/${event.id}/audit?limit=100`, tokenOrThrow(await getToken()), eventAuditResponseSchema)
  });
  const itemsQuery = useQuery({ queryKey: ['inventory', 'items', 'event-details'], queryFn: async () => apiRequest('/inventory/items?limit=100', tokenOrThrow(await getToken()), itemPageSchema) });
  const audit = auditQuery.data?.data;
  const names = new Map((itemsQuery.data?.data ?? []).map((item) => [item.id, item.name]));
  return <div className="dashboard-grid event-detail-page">
    <section className="event-detail-hero"><button type="button" className="driver-back-link" onClick={onBack}>← All events</button><div className="event-detail-title"><div><span className={`status-badge ${event.status.toLowerCase()}`}>{labels[event.status]}</span><h1>{event.name}</h1><p className="muted">{dateTime(event.startsAt)} · {event.location}</p></div><button className="button button-secondary" type="button" onClick={onEdit}>Edit event</button></div><p className="event-detail-drivers">Assigned drivers: {event.assignedDriverClerkUserIds.length ? event.assignedDriverClerkUserIds.map((id) => driverNames.get(id) ?? id).join(', ') : 'None'}</p></section>
    <nav className="event-detail-tabs" aria-label="Event details sections"><button type="button" className={tab === 'activity' ? 'selected' : ''} onClick={() => setTab('activity')}>Overview &amp; history</button><button type="button" className={tab === 'stock' ? 'selected' : ''} onClick={() => setTab('stock')}>Stock operations</button></nav>
    {tab === 'activity' && <>
      <section className="metric-grid event-detail-metrics"><Metric label="Stock trips" value={String(audit?.stock.trips.data.length ?? 0)} detail="Recent loads and returns" /><Metric label="Stock movements" value={String(audit?.stock.movements.data.length ?? 0)} detail="Recorded stock changes" /><Metric label="Reconciliation" value={audit?.stock.reconciliation ? 'Finalized' : 'Open'} detail={audit?.stock.reconciliation ? dateTime(audit.stock.reconciliation.createdAt) : 'Waiting for admin closeout'} /></section>
      <section className="panel"><div className="panel-heading"><div><p className="eyebrow">EVENT ACTIVITY</p><h2>Stock trip history</h2><p className="muted">Loads, returns, damage, reported missing items, and corrections.</p></div></div>
        {auditQuery.isPending ? <p className="muted">Loading event history…</p> : auditQuery.isError ? <p className="error-message" role="alert">{auditQuery.error.message}</p> : !audit?.stock.trips.data.length ? <p className="muted">No trips recorded for this event yet.</p> : <div className="driver-history-list">{[...audit.stock.trips.data].reverse().map((trip) => <article className="driver-history-card" key={trip.id}><span className={`driver-history-icon ${trip.operation.toLowerCase()}`}>{trip.operation === 'LOAD' ? '↑' : '↓'}</span><div className="driver-history-content"><div className="driver-history-heading"><div><strong>{trip.operation === 'LOAD' ? 'Loaded items' : 'Returned items'}</strong>{trip.correctsTripId && <span className="driver-correction-tag">Correction</span>}</div><time>{dateTime(trip.createdAt)}</time></div><ul>{trip.lines.map((line) => <li key={line.itemId}><span>{names.get(line.itemId) ?? line.itemId}</span><strong>{trip.operation === 'LOAD' ? `${line.quantity} loaded` : `${line.quantity} returned`}</strong>{line.damagedQuantity > 0 && <small>{line.damagedQuantity} damaged</small>}{line.missingQuantity > 0 && <small>{line.missingQuantity} reported missing</small>}</li>)}</ul>{trip.correctionReason && <p className="driver-history-reason">Correction reason: {trip.correctionReason}</p>}</div></article>)}</div>}
      </section>
      <section className="panel"><div className="panel-heading"><div><p className="eyebrow">CLOSEOUT</p><h2>Reconciliation</h2></div></div>{audit?.stock.reconciliation ? <p className="success-message">Finalized on {dateTime(audit.stock.reconciliation.createdAt)} · {audit.stock.reconciliation.lines.length} item/location allocations.</p> : <p className="muted">Not finalized. Open Stock operations when returns are complete.</p>}</section>
    </>}
    {tab === 'stock' && <AdminInventory key={event.id} events={[event]} initialEventId={event.id} />}
  </div>;
}

function EventCard({ event, driverNames, drivers, assigning, onAssign, onOpen, onEdit, onDelete }: { event: z.infer<typeof pageSchema>['data'][number]; driverNames: Map<string, string>; drivers: z.infer<typeof driversSchema>['data']; assigning: boolean; onAssign: (id: string) => void; onOpen: () => void; onEdit: () => void; onDelete: () => void }) {
  const [query, setQuery] = useState(''); const [driverId, setDriverId] = useState('');
  const assigned = new Set(event.assignedDriverClerkUserIds);
  const choices = drivers.filter((driver) => !assigned.has(driver.clerkUserId) && `${driver.displayName} ${driver.emailAddress ?? ''}`.toLowerCase().includes(query.toLowerCase()));
  return <article className="managed-event-card"><div className="managed-event-heading"><div><span className={`status-badge ${event.status.toLowerCase()}`}>{labels[event.status]}</span><h2>{event.name}</h2><p className="muted">{dateTime(event.startsAt)} · {event.location}</p></div><div className="managed-event-actions"><button className="button button-secondary button-small" type="button" onClick={onEdit}>Edit</button><button className="button button-danger button-small" type="button" onClick={onDelete}>Delete</button></div></div><p className="small-copy">{event.assignedDriverClerkUserIds.length ? `Drivers: ${event.assignedDriverClerkUserIds.map((id) => driverNames.get(id) ?? id).join(', ')}` : 'No drivers assigned'}</p><button className="button event-open-button" type="button" onClick={onOpen}>Open event <span aria-hidden="true">→</span></button>{event.status !== 'CLOSED' && <form className="event-assign-form" onSubmit={(e) => { e.preventDefault(); if (driverId) onAssign(driverId); }}><label>Search drivers<input type="search" value={query} onChange={(e) => { setQuery(e.target.value); setDriverId(''); }} placeholder="Name or email" /></label><label>Driver<select value={driverId} onChange={(e) => setDriverId(e.target.value)}><option value="">Select driver</option>{choices.map((driver) => <option key={driver.clerkUserId} value={driver.clerkUserId}>{driver.displayName}{driver.emailAddress ? ` · ${driver.emailAddress}` : ''}</option>)}</select></label><button className="button button-small" disabled={!driverId || assigning}>Assign</button></form>}</article>;
}

function Metric({ label, value, detail }: { label: string; value: string; detail: string }) { return <article className="metric-card"><p className="metric-label">{label}</p><p className="metric-value">{value}</p><p className="metric-detail">{detail}</p></article>; }
