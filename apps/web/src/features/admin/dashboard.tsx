import { useId, useRef, useState } from 'react';
import { useAuth } from '@clerk/react';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowUpRight, ChevronRight } from 'lucide-react';
import { apiRequest, eventAuditResponseSchema, eventMissingStockResponseSchema, eventsResponseSchema, itemPageSchema, overviewResponseSchema } from '../../shared/api.js';
import { AdminBilling } from './billing.js';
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

export type AdminSection = 'overview' | 'events' | 'stock-management' | 'user-access' | 'billing';

export function AdminDashboard({ section, onSelect }: { section: AdminSection; onSelect: (section: AdminSection) => void }) {
  const { getToken } = useAuth();
  const queryClient = useQueryClient();
  const [selectedEventId, setSelectedEventId] = useState('');
  const [cursors, setCursors] = useState({ tripAfter: '', movementAfter: '', invoiceAfter: '', paymentAfter: '' });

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
    placeholderData: (previous, query) => query?.queryKey[2] === selectedEventId ? previous : undefined,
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
  const invoiceSummary = selectedEventId ? audit?.invoiceSummary : overview?.invoices;
  const invoiceQuery = selectedEventId ? auditQuery : overviewQuery;
  const invoiceDetail = invoiceSummary
    ? `${invoiceSummary.issuedCount} issued ${invoiceSummary.issuedCount === 1 ? 'invoice' : 'invoices'} · ${selectedEventId ? 'Selected event' : 'All invoices'}`
    : invoiceQuery.isPending ? 'Loading balance…' : 'Balance unavailable';
  const itemNames = new Map((auditItemsQuery.data?.data ?? []).map((item) => [item.id, item.name]));

  return <div className="dashboard-grid">
    {section === 'overview' && <>
    <section className="section-heading">
      <div><p className="eyebrow">ADMIN WORKSPACE</p><h1>Operations overview</h1><p className="muted">Current stock, invoices, and payments.</p></div>
      <button className="button button-secondary" type="button" onClick={() => void queryClient.invalidateQueries()}>Refresh</button>
    </section>

    <section className="overview-totals" aria-label="Operations totals">
      {overviewQuery.isPending && <p className="muted" role="status">Loading operations totals…</p>}
      {overviewQuery.isError && <p className="error-message" role="alert">{overviewQuery.error.message}</p>}
      {overview && <div className="overview-workspace-metrics">
        <Metric label="Events" value={String(overview.events.count)} detail="View events" onClick={() => onSelect('events')} />
        <Metric label="Available stock" value={String(overview.stock.available)} detail="View stock management" onClick={() => onSelect('stock-management')} />
        <Metric label="Out on event" value={String(overview.stock.outOnEvent)} detail="Units out or awaiting event close" />
      </div>}
      <label className="event-picker overview-event-picker">Choose event
        <select value={selectedEventId} onChange={(event) => { setSelectedEventId(event.target.value); setCursors({ tripAfter: '', movementAfter: '', invoiceAfter: '', paymentAfter: '' }); }}>
          <option value="">Select an event</option>{events.map((event) => <option key={event.id} value={event.id}>{event.name} · {dateTime(event.startsAt)}</option>)}
        </select>
      </label>
      {eventsQuery.isError && <p className="error-message" role="alert">{eventsQuery.error.message}</p>}
      <div className="overview-event-metrics">
        <MissingStockMetric key={selectedEventId} eventId={selectedEventId} eventName={events.find((event) => event.id === selectedEventId)?.name} />
        <Metric label="Invoice balance due" value={invoiceSummary ? money(invoiceSummary.dueMinor) : '—'} detail={invoiceDetail} />
      </div>
    </section>

    <section className="panel audit-panel" aria-labelledby="event-activity-heading">
      <div className="panel-heading"><h2 id="event-activity-heading">Event activity</h2></div>
      {!selectedEventId && <p className="muted">Choose an event to see its stock, invoices, and payments.</p>}
      {auditQuery.isPending && selectedEventId && <p className="muted">Loading event activity…</p>}
      {auditQuery.isError && <p className="error-message">{auditQuery.error.message}</p>}
      {audit && <div className="audit-grid">
        <AuditSection title="Stock trips" entries={audit.stock.trips.data.map((trip) => {
          const lines = trip.lines.map((line) => trip.operation === 'LOAD'
            ? `${itemNames.get(line.itemId) ?? line.itemId}: ${line.quantity} loaded`
            : `${itemNames.get(line.itemId) ?? line.itemId}: ${line.quantity} returned${line.damagedQuantity ? `, ${line.damagedQuantity} damaged` : ''}${line.missingQuantity ? `, ${line.missingQuantity} reported missing` : ''}`);
          return `${trip.operation}${trip.correctsTripId ? ' correction' : ''} · ${lines.join('; ')} · by ${trip.actorDisplayName ?? 'Name unavailable'}${trip.correctionReason ? ` · Reason: ${trip.correctionReason}` : ''} · ${dateTime(trip.createdAt)}`;
        })} cursor={audit.stock.trips.pagination.nextCursor} onNext={(cursor) => setCursors((value) => ({ ...value, tripAfter: cursor }))} />
        <AuditSection title="Stock movements" entries={audit.stock.movements.data.map((movement) => `${movement.operation} · ${movement.quantityDelta} · ${movement.reason} · ${dateTime(movement.createdAt)}`)} cursor={audit.stock.movements.pagination.nextCursor} onNext={(cursor) => setCursors((value) => ({ ...value, movementAfter: cursor }))} />
        <AuditSection title="Invoices" entries={audit.invoices.data.map((invoice) => invoice.status === 'DRAFT'
          ? 'Draft · Not payable'
          : `${invoice.invoiceNumber ?? 'Issued invoice'} · Due ${money(invoice.dueMinor)}${invoice.creditedMinor > 0 ? ` · Waived ${money(invoice.creditedMinor)}` : ''}`)} cursor={audit.invoices.pagination.nextCursor} onNext={(cursor) => setCursors((value) => ({ ...value, invoiceAfter: cursor }))} />
        <AuditSection title="Payments" entries={audit.payments.data.map((payment) => `${money(payment.amountMinor)} · ${payment.paymentMethod} · ${dateTime(payment.createdAt)}`)} cursor={audit.payments.pagination.nextCursor} onNext={(cursor) => setCursors((value) => ({ ...value, paymentAfter: cursor }))} />
        <div className="audit-card"><h3>Reconciliation</h3>{audit.stock.reconciliation ? <p>{audit.stock.reconciliation.lines.length} items reviewed · {dateTime(audit.stock.reconciliation.createdAt)}</p> : <p className="muted">Not finalized</p>}</div>
      </div>}
    </section>
    </>}
    {section === 'user-access' && <AdminUserAccess />}
    {section === 'billing' && <AdminBilling events={events} />}
  </div>;
}

function Metric({ label, value, detail, onClick, dialog, disabled }: {
  label: string; value: string; detail: string; onClick?: () => void; dialog?: boolean; disabled?: boolean
}) {
  const contents = <>
    <span className="metric-label">{label}</span>
    <span className="metric-value">{value}</span>
    <span className="metric-detail">{detail}</span>
  </>;
  if (!onClick) return <article className="metric-card">{contents}</article>;
  const Icon = dialog ? ChevronRight : ArrowUpRight;
  return <button type="button" className="metric-card overview-metric-action" onClick={onClick} disabled={disabled}
    aria-haspopup={dialog ? 'dialog' : undefined}>
    <Icon size={16} aria-hidden="true" />
    {contents}
  </button>;
}

function MissingStockMetric({ eventId, eventName }: { eventId: string; eventName: string | undefined }) {
  const { getToken } = useAuth();
  const dialog = useRef<HTMLDialogElement>(null);
  const dialogTitle = useId();
  const reportQuery = useInfiniteQuery({
    queryKey: ['reports', 'event-missing-stock', eventId],
    enabled: Boolean(eventId),
    initialPageParam: '',
    queryFn: async ({ pageParam, signal }) => {
      const params = new URLSearchParams({ limit: '25' });
      if (pageParam) params.set('after', pageParam);
      return apiRequest(`/reports/events/${eventId}/missing-stock?${params}`, requireToken(await getToken()), eventMissingStockResponseSchema, { signal });
    },
    getNextPageParam: (page) => page.data.history.pagination.nextCursor ?? undefined
  });
  const report = reportQuery.data?.pages[0]?.data;
  const history = reportQuery.data?.pages.flatMap((page) => page.data.history.data) ?? [];
  const confirmed = report?.status === 'CONFIRMED';
  const detail = !eventId ? 'Choose an event above'
    : report ? confirmed ? `Still missing · ${report.restoredQuantity} restored` : 'Reported before reconciliation'
    : reportQuery.isError ? 'Unavailable · View details' : 'Loading missing stock…';

  return <>
    <Metric label="Missing items" value={report ? String(report.remainingQuantity) : '—'} detail={detail}
      onClick={() => dialog.current?.showModal()} dialog disabled={!eventId} />
    <dialog ref={dialog} className="modal-card missing-stock-dialog" aria-labelledby={dialogTitle}>
      <div className="modal-heading">
        <div><h2 id={dialogTitle}>Missing items</h2>{eventName && <p className="muted">{eventName}</p>}</div>
        <button className="button button-secondary" type="button" onClick={() => dialog.current?.close()}>Close</button>
      </div>
      <div className="missing-stock-dialog-body">
        {reportQuery.isPending && <p className="muted" role="status">Loading missing stock…</p>}
        {reportQuery.isError && !report && <div role="alert"><p className="error-message">Could not load missing stock.</p><button type="button" className="button button-secondary" onClick={() => void reportQuery.refetch()}>Try again</button></div>}
        {report && <>
          {history.length > 0 && <section className="missing-stock-history" aria-label="Missing stock history">
            <h3>History</h3>
            <ol className="missing-stock-timeline">{history.map((entry) => {
              const role = entry.actorRole === 'ADMIN' ? 'Admin' : entry.actorRole === 'DRIVER' ? 'Driver' : null;
              const action = { REPORTED: 'reported missing', CORRECTED: 'missing after correction', CONFIRMED: 'confirmed missing', RESTORED: 'restored' }[entry.type];
              return <li key={`${entry.type}-${entry.id}`}>
                <p className="missing-stock-meta">
                  <time dateTime={entry.createdAt}>{dateTime(entry.createdAt)}</time>
                  <span>{entry.actorDisplayName ?? 'Name unavailable'}{role && ` · ${role}${entry.actorRoleIsCurrent ? ' (current role)' : ''}`}</span>
                </p>
                <ul className="missing-stock-entry-items">{entry.items.map((item) => <li key={item.itemId}>
                  <strong>{item.itemName ?? 'Unknown item'}</strong><span>{item.quantity} {action}</span>
                </li>)}</ul>
                {entry.reason && <p className="missing-stock-reason">{entry.reason}</p>}
              </li>;
            })}</ol>
            {reportQuery.hasNextPage && <button className="button button-secondary" type="button" disabled={reportQuery.isFetchingNextPage} onClick={() => void reportQuery.fetchNextPage()}>{reportQuery.isFetchingNextPage ? 'Loading…' : 'Load more history'}</button>}
          </section>}
          {history.length === 0 && report.items.length === 0 && <p className="muted">No missing items recorded for this event.</p>}
          {report.items.length > 0 && <section className="missing-stock-history" aria-label="Item balances and billing">
            <h3>{confirmed ? 'Item balances and billing' : 'Reported item balances'}</h3>
            {confirmed && report.items.some((item) => item.invoices.length > 0) && <p className="muted">Payment amounts apply to the entire linked invoice.</p>}
            <ul className="missing-stock-list">{report.items.map((item) => <li key={item.itemId}>
              <div>
                <strong>{item.itemName ?? 'Unknown item'}</strong>
                {confirmed && <p className="muted">{item.missingQuantity} confirmed · {item.restoredQuantity} restored</p>}
                {confirmed && item.invoices.length === 0 && <p className="muted">No issued shortage invoice</p>}
                {item.invoices.map((invoice) => <div className="missing-stock-billing" key={invoice.id}>
                  <p><strong>{invoice.invoiceNumber ?? 'Issued invoice'}</strong> · {invoice.paidMinor > 0 ? `Payment received ${money(invoice.paidMinor)}` : 'No payment received'}</p>
                  <p className="muted">{invoice.creditedMinor > 0 && `${money(invoice.creditedMinor)} waived · `}Due {money(invoice.dueMinor)}</p>
                </div>)}
              </div>
              <span>{item.remainingQuantity} {confirmed ? 'still missing' : 'reported missing'}</span>
            </li>)}</ul>
          </section>}
          {reportQuery.isFetchNextPageError && <p className="error-message" role="alert">Could not load more history. Try again.</p>}
          {reportQuery.isRefetchError && !reportQuery.isFetchNextPageError && <p className="error-message" role="alert">Could not refresh these counts. <button className="text-button" type="button" onClick={() => void reportQuery.refetch()}>Try again</button></p>}
        </>}
      </div>
    </dialog>
  </>;
}

function AuditSection({ title, entries, cursor, onNext }: { title: string; entries: string[]; cursor: string | null; onNext: (cursor: string) => void }) {
  return <div className="audit-card"><h3>{title}</h3>{entries.length ? <ul>{entries.map((entry, index) => <li key={`${entry}-${index}`}>{entry}</li>)}</ul> : <p className="muted">No records yet.</p>}{cursor && <button className="text-button" type="button" onClick={() => onNext(cursor)}>Load next page</button>}</div>;
}
