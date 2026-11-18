import { useState } from 'react';
import { useAuth } from '@clerk/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { apiRequest, apiRequestNoContent, eventAuditResponseSchema, eventsResponseSchema, overviewResponseSchema } from '../../shared/api.js';
import { AdminInventory } from './inventory.js';
import { AdminBilling } from './billing.js';
import { AdminWorkforce } from './workforce.js';

function requireToken(token: string | null): string {
  if (!token) throw new Error('Your session expired. Please sign in again.');
  return token;
}

const createEventSchema = z.object({ name: z.string().trim().min(1).max(160), startsAt: z.string().datetime(), location: z.string().trim().min(1).max(240) }).strict();
const assignmentSchema = z.object({ clerkUserId: z.string().regex(/^user_[A-Za-z0-9]+$/) }).strict();
const inviteDriverSchema = z.object({ displayName: z.string().trim().min(1).max(160), emailAddress: z.string().trim().email().max(254) }).strict();
const eventFormSchema = z.object({ name: z.string().trim().min(1).max(160), startsAt: z.string().min(1), location: z.string().trim().min(1).max(240) });
const driverAccountSchema = z.object({ clerkUserId: z.string(), displayName: z.string(), emailAddress: z.string().nullable() });
const driversResponseSchema = z.object({ data: z.array(driverAccountSchema) });
const driverSearchResponseSchema = driversResponseSchema;

function money(minor: number): string {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(minor / 100);
}

function dateTime(value: string): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}

export type AdminSection = 'overview' | 'inventory' | 'billing' | 'workforce';

export function AdminDashboard({ section }: { section: AdminSection }) {
  const { getToken } = useAuth();
  const queryClient = useQueryClient();
  const [selectedEventId, setSelectedEventId] = useState('');
  const [cursors, setCursors] = useState({ tripAfter: '', movementAfter: '', invoiceAfter: '', paymentAfter: '', ledgerAfter: '' });
  const [message, setMessage] = useState('');
  const [driverMessage, setDriverMessage] = useState('');
  const [driverSearchText, setDriverSearchText] = useState('');
  const [inviteName, setInviteName] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');

  const overviewQuery = useQuery({
    queryKey: ['reports', 'overview'],
    queryFn: async () => apiRequest('/reports/overview', requireToken(await getToken()), overviewResponseSchema)
  });
  const eventsQuery = useQuery({
    queryKey: ['events'],
    queryFn: async () => apiRequest('/events', requireToken(await getToken()), eventsResponseSchema)
  });
  const driversQuery = useQuery({
    queryKey: ['drivers'],
    queryFn: async () => apiRequest('/drivers', requireToken(await getToken()), driversResponseSchema)
  });
  const clerkDriverSearchQuery = useQuery({
    queryKey: ['driver-search', driverSearchText.trim()],
    enabled: driverSearchText.trim().length >= 2,
    queryFn: async () => {
      const params = new URLSearchParams({ query: driverSearchText.trim() });
      return apiRequest(`/drivers/search?${params}`, requireToken(await getToken()), driverSearchResponseSchema);
    }
  });
  const auditQuery = useQuery({
    queryKey: ['reports', 'event-audit', selectedEventId, cursors],
    enabled: section === 'overview' && Boolean(selectedEventId),
    queryFn: async () => {
      const params = new URLSearchParams({ limit: '25' });
      for (const [key, value] of Object.entries(cursors)) if (value) params.set(key, value);
      return apiRequest(`/reports/events/${selectedEventId}/audit?${params}`, requireToken(await getToken()), eventAuditResponseSchema);
    }
  });

  const createEvent = useMutation({
    mutationFn: async (body: z.infer<typeof createEventSchema>) => apiRequest(
      '/events', requireToken(await getToken()), z.object({ data: z.object({ id: z.string() }) }),
      { method: 'POST', body: JSON.stringify(body) }
    ),
    onSuccess: async () => {
      setMessage('Event created.');
      await queryClient.invalidateQueries({ queryKey: ['events'] });
    }
  });
  const assignDriver = useMutation({
    mutationFn: async ({ eventId, clerkUserId }: { eventId: string; clerkUserId: string }) => {
      const body = assignmentSchema.parse({ clerkUserId });
      await apiRequestNoContent(`/events/${eventId}/drivers`, requireToken(await getToken()), { method: 'POST', body: JSON.stringify(body) });
    },
    onSuccess: async () => {
      setMessage('Driver assigned to event.');
      await queryClient.invalidateQueries({ queryKey: ['events'] });
    }
  });
  const addDriver = useMutation({
    mutationFn: async (clerkUserId: string) => {
      const body = assignmentSchema.parse({ clerkUserId });
      return apiRequest('/drivers', requireToken(await getToken()), z.object({ data: driverAccountSchema.extend({ role: z.literal('DRIVER') }) }), {
        method: 'POST', body: JSON.stringify(body)
      });
    },
    onSuccess: async (result) => {
      setDriverMessage(`${result.data.displayName} added as a driver.`);
      setDriverSearchText('');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['drivers'] }),
        queryClient.invalidateQueries({ queryKey: ['driver-search'] })
      ]);
    }
  });
  const inviteDriver = useMutation({
    mutationFn: async (body: z.infer<typeof inviteDriverSchema>) => {
      const parsed = inviteDriverSchema.parse(body);
      return apiRequest('/drivers/invitations', requireToken(await getToken()), z.object({ data: z.object({ id: z.string(), emailAddress: z.string(), status: z.string() }) }), {
        method: 'POST', body: JSON.stringify(parsed)
      });
    },
    onSuccess: async (result) => {
      setDriverMessage(`Invitation sent to ${result.data.emailAddress}. They will appear in the driver list after accepting and signing in.`);
      setInviteName('');
      setInviteEmail('');
    }
  });

  function submitEvent(formData: FormData) {
    setMessage('');
    const parsed = eventFormSchema.safeParse({
      name: formData.get('name'),
      startsAt: formData.get('startsAt'),
      location: formData.get('location')
    });
    if (!parsed.success) {
      setMessage('Enter an event name, date, and location.');
      return;
    }
    const result = createEventSchema.safeParse({
      ...parsed.data,
      startsAt: new Date(parsed.data.startsAt).toISOString()
    });
    if (!result.success) {
      setMessage('Enter a valid event date.');
      return;
    }
    createEvent.mutate(result.data);
  }

  const overview = overviewQuery.data?.data;
  const events = eventsQuery.data?.data ?? [];
  const audit = auditQuery.data?.data;

  return <div className="dashboard-grid">
    {section === 'overview' && <>
    <section className="section-heading">
      <div><p className="eyebrow">ADMIN WORKSPACE</p><h1>Operations overview</h1><p className="muted">Current stock, invoices, payments, and workforce balances.</p></div>
      <button className="button button-secondary" type="button" onClick={() => void queryClient.invalidateQueries()}>Refresh</button>
    </section>

    {overviewQuery.isPending ? <p className="muted">Loading operations totals…</p> : overviewQuery.isError ? <p className="error-message">{overviewQuery.error.message}</p> : overview && <section className="metric-grid" aria-label="Operations totals">
      <Metric label="Events" value={String(overview.events.count)} detail="All scheduled events" />
      <Metric label="Available stock" value={String(overview.stock.available)} detail="Whole units across locations" />
      <Metric label="Out on event" value={String(overview.stock.outOnEvent)} detail={`${overview.stock.damaged} damaged · ${overview.stock.missing} missing`} />
      <Metric label="Invoice balance due" value={money(overview.invoices.dueMinor)} detail={`${overview.invoices.issuedCount} issued invoices`} />
      <Metric label="Worker payable" value={money(overview.workforce.pendingMinor)} detail={`${overview.workforce.workerCount} workers · INR`} />
    </section>}

    <section className="panel">
      <div className="panel-heading"><div><p className="eyebrow">SCHEDULING</p><h2>Create event</h2></div></div>
      <form action={(data) => submitEvent(data)} className="form-grid">
        <label>Event name<input name="name" maxLength={160} required placeholder="Weekend catering" /></label>
        <label>Starts at<input name="startsAt" type="datetime-local" required /></label>
        <label>Location<input name="location" maxLength={240} required placeholder="Venue or address" /></label>
        <button className="button" disabled={createEvent.isPending}>Create event</button>
      </form>
      {createEvent.isError && <p className="error-message">{createEvent.error.message}</p>}
      {message && <p className="success-message" role="status">{message}</p>}
    </section>

    <section className="panel">
      <div className="panel-heading"><div><p className="eyebrow">DRIVER ACCESS</p><h2>Invite a new driver</h2><p className="muted">Enter their name and email. Clerk sends the invitation; the driver sets up their own sign-in.</p></div></div>
      <form className="form-grid driver-invite-form" onSubmit={(event) => { event.preventDefault(); const parsed = inviteDriverSchema.safeParse({ displayName: inviteName, emailAddress: inviteEmail }); if (parsed.success) inviteDriver.mutate(parsed.data); }}>
        <label>Driver name<input value={inviteName} onChange={(event) => setInviteName(event.target.value)} maxLength={160} required placeholder="Driver name" /></label>
        <label>Email address<input type="email" value={inviteEmail} onChange={(event) => setInviteEmail(event.target.value)} maxLength={254} required placeholder="driver@example.com" /></label>
        <button className="button" type="submit" disabled={inviteDriver.isPending}>{inviteDriver.isPending ? 'Sending invitation...' : 'Send invitation'}</button>
      </form>
      {inviteDriver.isError && <p className="error-message">{inviteDriver.error.message}</p>}
      {driverMessage && <p className="success-message" role="status">{driverMessage}</p>}
    </section>

    <section className="panel">
      <div className="panel-heading"><div><p className="eyebrow">EXISTING CLERK USER</p><h2>Add an existing account</h2><p className="muted">If the driver already has a Clerk account, search by name or email and add that account instead.</p></div></div>
      <label className="driver-search-label">Search Clerk users<input type="search" value={driverSearchText} onChange={(event) => setDriverSearchText(event.target.value)} placeholder="Name or email address" autoComplete="off" /></label>
      {driverSearchText.trim().length > 0 && driverSearchText.trim().length < 2 && <p className="muted">Type at least two characters to search.</p>}
      {clerkDriverSearchQuery.isFetching && <p className="muted">Searching Clerk accounts...</p>}
      {clerkDriverSearchQuery.isError && <p className="error-message">{clerkDriverSearchQuery.error.message}</p>}
      {clerkDriverSearchQuery.data && (clerkDriverSearchQuery.data.data.length ? <ul className="driver-search-results">
        {clerkDriverSearchQuery.data.data.map((candidate) => <li key={candidate.clerkUserId}>
          <span><strong>{candidate.displayName}</strong>{candidate.emailAddress && <small>{candidate.emailAddress}</small>}</span>
          <button className="button button-small" type="button" disabled={addDriver.isPending} onClick={() => addDriver.mutate(candidate.clerkUserId)}>{addDriver.isPending ? 'Adding...' : 'Add driver'}</button>
        </li>)}
      </ul> : <p className="muted">No eligible Clerk accounts found. The driver must have an account in this Clerk instance first.</p>)}
      {addDriver.isError && <p className="error-message">{addDriver.error.message}</p>}
    </section>

    <section className="panel">
      <div className="panel-heading"><div><p className="eyebrow">EVENTS</p><h2>Assign a driver</h2></div></div>
      {eventsQuery.isPending ? <p className="muted">Loading events…</p> : eventsQuery.isError ? <p className="error-message">{eventsQuery.error.message}</p> : events.length === 0 ? <p className="muted">Create an event to begin assigning drivers.</p> : <div className="event-list">
        {events.map((event) => <DriverAssignment key={event.id} event={event} drivers={driversQuery.data?.data ?? []} onAssign={(clerkUserId) => assignDriver.mutate({ eventId: event.id, clerkUserId })} pending={assignDriver.isPending} />)}
      </div>}
      {driversQuery.isError && <p className="error-message">Could not load drivers: {driversQuery.error.message}</p>}
      {!driversQuery.isPending && !driversQuery.isError && !driversQuery.data?.data.length && <p className="muted">Add a driver above before assigning one to an event.</p>}
      {assignDriver.isError && <p className="error-message">{assignDriver.error.message}</p>}
    </section>

    <section className="panel audit-panel">
      <div className="panel-heading"><div><p className="eyebrow">AUDIT</p><h2>Event activity</h2></div>
        <label className="event-picker">Choose event<select value={selectedEventId} onChange={(event) => { setSelectedEventId(event.target.value); setCursors({ tripAfter: '', movementAfter: '', invoiceAfter: '', paymentAfter: '', ledgerAfter: '' }); }}>
          <option value="">Select an event</option>{events.map((event) => <option key={event.id} value={event.id}>{event.name} · {dateTime(event.startsAt)}</option>)}
        </select></label>
      </div>
      {auditQuery.isPending && selectedEventId && <p className="muted">Loading event activity…</p>}
      {auditQuery.isError && <p className="error-message">{auditQuery.error.message}</p>}
      {audit && <div className="audit-grid">
        <AuditSection title="Stock trips" entries={audit.stock.trips.data.map((trip) => `${trip.operation} · ${trip.lines.length} item lines · ${dateTime(trip.createdAt)}`)} cursor={audit.stock.trips.pagination.nextCursor} onNext={(cursor) => setCursors((value) => ({ ...value, tripAfter: cursor }))} />
        <AuditSection title="Stock movements" entries={audit.stock.movements.data.map((movement) => `${movement.operation} · ${movement.quantityDelta} · ${movement.reason} · ${dateTime(movement.createdAt)}`)} cursor={audit.stock.movements.pagination.nextCursor} onNext={(cursor) => setCursors((value) => ({ ...value, movementAfter: cursor }))} />
        <AuditSection title="Invoices" entries={audit.invoices.data.map((invoice) => `${invoice.invoiceNumber ?? 'Draft'} · ${invoice.paymentStatus} · due ${money(invoice.dueMinor)}`)} cursor={audit.invoices.pagination.nextCursor} onNext={(cursor) => setCursors((value) => ({ ...value, invoiceAfter: cursor }))} />
        <AuditSection title="Payments" entries={audit.payments.data.map((payment) => `${money(payment.amountMinor)} · ${payment.paymentMethod} · ${dateTime(payment.createdAt)}`)} cursor={audit.payments.pagination.nextCursor} onNext={(cursor) => setCursors((value) => ({ ...value, paymentAfter: cursor }))} />
        <AuditSection title="Workforce ledger" entries={audit.workforceLedger.data.map((entry) => `${entry.kind} · ${money(entry.amountMinor)} · ${entry.reason}`)} cursor={audit.workforceLedger.pagination.nextCursor} onNext={(cursor) => setCursors((value) => ({ ...value, ledgerAfter: cursor }))} />
        <div className="audit-card"><h3>Reconciliation</h3>{audit.stock.reconciliation ? <p>{audit.stock.reconciliation.lines.length} item/location allocations · {dateTime(audit.stock.reconciliation.createdAt)}</p> : <p className="muted">Not finalized</p>}</div>
      </div>}
    </section>
    </>}
    {section === 'inventory' && <AdminInventory events={events} />}
    {section === 'billing' && <AdminBilling events={events} />}
    {section === 'workforce' && <AdminWorkforce events={events} />}
  </div>;
}

function Metric({ label, value, detail }: { label: string; value: string; detail: string }) {
  return <article className="metric-card"><p className="metric-label">{label}</p><p className="metric-value">{value}</p><p className="metric-detail">{detail}</p></article>;
}

function DriverAssignment({ event, drivers, onAssign, pending }: { event: { id: string; name: string; startsAt: string; location: string; assignedDriverClerkUserIds: string[] }; drivers: Array<z.infer<typeof driverAccountSchema>>; onAssign: (clerkUserId: string) => void; pending: boolean }) {
  const [searchText, setSearchText] = useState('');
  const [clerkUserId, setClerkUserId] = useState('');
  const assignedIds = new Set(event.assignedDriverClerkUserIds);
  const assignedNames = event.assignedDriverClerkUserIds.map((id) => drivers.find((driver) => driver.clerkUserId === id)?.displayName ?? id);
  const filteredDrivers = drivers.filter((driver) => !assignedIds.has(driver.clerkUserId) && `${driver.displayName} ${driver.emailAddress}`.toLowerCase().includes(searchText.trim().toLowerCase()));
  return <article className="event-row">
    <div><h3>{event.name}</h3><p className="muted">{dateTime(event.startsAt)} · {event.location}</p><p className="small-copy">{assignedNames.length ? `Assigned: ${assignedNames.join(', ')}` : 'No drivers assigned yet'}</p></div>
    <form className="inline-form driver-assignment-form" onSubmit={(formEvent) => { formEvent.preventDefault(); const parsed = assignmentSchema.safeParse({ clerkUserId }); if (parsed.success) onAssign(parsed.data.clerkUserId); }}>
      <label className="driver-picker-search">Search drivers<input type="search" value={searchText} onChange={(inputEvent) => { setSearchText(inputEvent.target.value); setClerkUserId(''); }} placeholder="Name or email" /></label>
      <label className="driver-picker-select">Select driver<select aria-label={`Select driver for ${event.name}`} value={clerkUserId} onChange={(inputEvent) => setClerkUserId(inputEvent.target.value)}>
        <option value="">Choose a driver</option>{filteredDrivers.map((driver) => <option key={driver.clerkUserId} value={driver.clerkUserId}>{driver.displayName}{driver.emailAddress ? ` · ${driver.emailAddress}` : ''}</option>)}
      </select></label>
      <button className="button button-small" disabled={pending || !clerkUserId}>Assign</button>
    </form>
  </article>;
}

function AuditSection({ title, entries, cursor, onNext }: { title: string; entries: string[]; cursor: string | null; onNext: (cursor: string) => void }) {
  return <div className="audit-card"><h3>{title}</h3>{entries.length ? <ul>{entries.map((entry, index) => <li key={`${entry}-${index}`}>{entry}</li>)}</ul> : <p className="muted">No records yet.</p>}{cursor && <button className="text-button" type="button" onClick={() => onNext(cursor)}>Load next page</button>}</div>;
}
