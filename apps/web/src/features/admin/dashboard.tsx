import { useState } from 'react';
import { useAuth } from '@clerk/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest, eventAuditResponseSchema, eventsResponseSchema, itemPageSchema, overviewResponseSchema } from '../../shared/api.js';
import { AdminInventory } from './inventory.js';
import { AdminBilling } from './billing.js';
import { AdminWorkforce } from './workforce.js';
import { AdminDrivers } from './drivers.js';
import { AdminUserAccess } from './user-access.js';

function requireToken(token: string | null): string {
  if (!token) throw new Error('Your session expired. Please sign in again.');
  return token;
}


function money(minor: number): string {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(minor / 100);
}

function dateTime(value: string): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}

export type AdminSection = 'overview' | 'events' | 'stock-management' | 'drivers' | 'user-access' | 'inventory' | 'billing' | 'workforce';

export function AdminDashboard({ section }: { section: AdminSection }) {
  const { getToken } = useAuth();
  const queryClient = useQueryClient();
  const [selectedEventId, setSelectedEventId] = useState('');
  const [cursors, setCursors] = useState({ tripAfter: '', movementAfter: '', invoiceAfter: '', paymentAfter: '', ledgerAfter: '' });

  const overviewQuery = useQuery({
    queryKey: ['reports', 'overview'],
    queryFn: async () => apiRequest('/reports/overview', requireToken(await getToken()), overviewResponseSchema)
  });
  const eventsQuery = useQuery({
    queryKey: ['events'],
    queryFn: async () => apiRequest('/events', requireToken(await getToken()), eventsResponseSchema)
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
  const auditItemsQuery = useQuery({
    queryKey: ['inventory', 'items', 'event-audit'], enabled: section === 'overview' && Boolean(selectedEventId),
    queryFn: async () => apiRequest('/inventory/items?limit=100', requireToken(await getToken()), itemPageSchema)
  });


  const overview = overviewQuery.data?.data;
  const events = eventsQuery.data?.data ?? [];
  const audit = auditQuery.data?.data;
  const itemNames = new Map((auditItemsQuery.data?.data ?? []).map((item) => [item.id, item.name]));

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

    <section className="panel audit-panel">
      <div className="panel-heading"><div><p className="eyebrow">AUDIT</p><h2>Event activity</h2></div>
        <label className="event-picker">Choose event<select value={selectedEventId} onChange={(event) => { setSelectedEventId(event.target.value); setCursors({ tripAfter: '', movementAfter: '', invoiceAfter: '', paymentAfter: '', ledgerAfter: '' }); }}>
          <option value="">Select an event</option>{events.map((event) => <option key={event.id} value={event.id}>{event.name} · {dateTime(event.startsAt)}</option>)}
        </select></label>
      </div>
      {auditQuery.isPending && selectedEventId && <p className="muted">Loading event activity…</p>}
      {auditQuery.isError && <p className="error-message">{auditQuery.error.message}</p>}
      {audit && <div className="audit-grid">
        <AuditSection title="Stock trips" entries={audit.stock.trips.data.map((trip) => {
          const lines = trip.lines.map((line) => trip.operation === 'LOAD'
            ? `${itemNames.get(line.itemId) ?? line.itemId}: ${line.quantity} loaded`
            : `${itemNames.get(line.itemId) ?? line.itemId}: ${line.quantity} returned${line.damagedQuantity ? `, ${line.damagedQuantity} damaged` : ''}${line.missingQuantity ? `, ${line.missingQuantity} reported missing` : ''}`);
          return `${trip.operation}${trip.correctsTripId ? ' correction' : ''} · ${lines.join('; ')} · by ${trip.actorClerkUserId}${trip.correctionReason ? ` · Reason: ${trip.correctionReason}` : ''} · ${dateTime(trip.createdAt)}`;
        })} cursor={audit.stock.trips.pagination.nextCursor} onNext={(cursor) => setCursors((value) => ({ ...value, tripAfter: cursor }))} />
        <AuditSection title="Stock movements" entries={audit.stock.movements.data.map((movement) => `${movement.operation} · ${movement.quantityDelta} · ${movement.reason} · ${dateTime(movement.createdAt)}`)} cursor={audit.stock.movements.pagination.nextCursor} onNext={(cursor) => setCursors((value) => ({ ...value, movementAfter: cursor }))} />
        <AuditSection title="Invoices" entries={audit.invoices.data.map((invoice) => `${invoice.invoiceNumber ?? 'Draft'} · ${invoice.paymentStatus} · due ${money(invoice.dueMinor)}`)} cursor={audit.invoices.pagination.nextCursor} onNext={(cursor) => setCursors((value) => ({ ...value, invoiceAfter: cursor }))} />
        <AuditSection title="Payments" entries={audit.payments.data.map((payment) => `${money(payment.amountMinor)} · ${payment.paymentMethod} · ${dateTime(payment.createdAt)}`)} cursor={audit.payments.pagination.nextCursor} onNext={(cursor) => setCursors((value) => ({ ...value, paymentAfter: cursor }))} />
        <AuditSection title="Workforce ledger" entries={audit.workforceLedger.data.map((entry) => `${entry.kind} · ${money(entry.amountMinor)} · ${entry.reason}`)} cursor={audit.workforceLedger.pagination.nextCursor} onNext={(cursor) => setCursors((value) => ({ ...value, ledgerAfter: cursor }))} />
        <div className="audit-card"><h3>Reconciliation</h3>{audit.stock.reconciliation ? <p>{audit.stock.reconciliation.lines.length} item/location allocations · {dateTime(audit.stock.reconciliation.createdAt)}</p> : <p className="muted">Not finalized</p>}</div>
      </div>}
    </section>
    </>}
    {section === 'inventory' && <AdminInventory events={events} />}
    {section === 'drivers' && <AdminDrivers />}
    {section === 'user-access' && <AdminUserAccess />}
    {section === 'billing' && <AdminBilling events={events} />}
    {section === 'workforce' && <AdminWorkforce events={events} />}
  </div>;
}

function Metric({ label, value, detail }: { label: string; value: string; detail: string }) {
  return <article className="metric-card"><p className="metric-label">{label}</p><p className="metric-value">{value}</p><p className="metric-detail">{detail}</p></article>;
}

function AuditSection({ title, entries, cursor, onNext }: { title: string; entries: string[]; cursor: string | null; onNext: (cursor: string) => void }) {
  return <div className="audit-card"><h3>{title}</h3>{entries.length ? <ul>{entries.map((entry, index) => <li key={`${entry}-${index}`}>{entry}</li>)}</ul> : <p className="muted">No records yet.</p>}{cursor && <button className="text-button" type="button" onClick={() => onNext(cursor)}>Load next page</button>}</div>;
}
