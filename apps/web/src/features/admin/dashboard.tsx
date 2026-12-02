import { useId, useRef, useState, type ReactNode } from 'react';
import { useAuth } from '@clerk/react';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowUpRight, ChevronRight } from 'lucide-react';
import { apiRequest, eventAuditResponseSchema, eventMissingStockResponseSchema, eventsResponseSchema, overviewResponseSchema, type EventAudit } from '../../shared/api.js';
import { ErrorState, LoadingState } from '../../shared/components/data-state.js';
import { RefreshButton } from '../../shared/components/tooltip.js';
import { Skeleton } from '../../shared/components/ui.js';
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
const initialActivityCursors = { tripAfter: '', movementAfter: '', invoiceAfter: '', paymentAfter: '' };
type ActivitySource = keyof typeof initialActivityCursors;

export function AdminDashboard({ section, onSelect }: { section: AdminSection; onSelect: (section: AdminSection) => void }) {
  const { getToken } = useAuth();
  const queryClient = useQueryClient();
  const [selectedEventId, setSelectedEventId] = useState('');
  const [cursors, setCursors] = useState(initialActivityCursors);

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
      const params = new URLSearchParams({ limit: '25', movementView: 'activity' });
      for (const [key, value] of Object.entries(cursors)) if (value) params.set(key, value);
      return apiRequest(`/reports/events/${selectedEventId}/audit?${params}`, requireToken(await getToken()), eventAuditResponseSchema);
    }
  });
  const overview = overviewQuery.data?.data;
  const events = eventsQuery.data?.data ?? [];
  const audit = auditQuery.data?.data;
  const invoiceSummary = selectedEventId ? audit?.invoiceSummary : overview?.invoices;
  const invoiceQuery = selectedEventId ? auditQuery : overviewQuery;
  const invoiceDetail = invoiceSummary
    ? `${invoiceSummary.issuedCount} issued ${invoiceSummary.issuedCount === 1 ? 'invoice' : 'invoices'} · ${selectedEventId ? 'Selected event' : 'All invoices'}`
    : invoiceQuery.isPending ? 'Loading balance…' : 'Balance unavailable';

  return <div className="dashboard-grid">
    {section === 'overview' && <>
    <section className="section-heading">
      <div><p className="eyebrow">ADMIN WORKSPACE</p><h1>Operations overview</h1><p className="muted">Current stock, invoices, and payments.</p></div>
      <RefreshButton label="Refresh overview" refreshing={overviewQuery.isFetching || eventsQuery.isFetching || auditQuery.isFetching}
        onRefresh={() => void queryClient.invalidateQueries({ predicate: (query) => query.queryKey[0] === 'reports' || query.queryKey[0] === 'events' })} />
    </section>

    <section className="overview-totals" aria-label="Operations totals">
      {overviewQuery.isPending && <LoadingState label="Loading operations totals" layout="metrics" className="overview-workspace-metrics" />}
      {overviewQuery.isError && <ErrorState title="Could not load operations totals" message={overviewQuery.error.message} onRetry={() => void overviewQuery.refetch()} retrying={overviewQuery.isFetching} />}
      {overview && <div className="overview-workspace-metrics">
        <Metric label="Events" value={String(overview.events.count)} detail="View events" onClick={() => onSelect('events')} />
        <Metric label="Available stock" value={String(overview.stock.available)} detail="View stock management" onClick={() => onSelect('stock-management')} />
        <Metric label="Out on event" value={String(overview.stock.outOnEvent)} detail="Units out or awaiting event close" />
      </div>}
      <label className="event-picker overview-event-picker">Choose event
        <select value={selectedEventId} disabled={eventsQuery.isPending} onChange={(event) => { setSelectedEventId(event.target.value); setCursors(initialActivityCursors); }}>
          <option value="">{eventsQuery.isPending ? 'Loading events…' : 'Select an event'}</option>{events.map((event) => <option key={event.id} value={event.id}>{event.name} · {dateTime(event.startsAt)}</option>)}
        </select>
      </label>
      {eventsQuery.isError && <p className="error-message" role="alert">{eventsQuery.error.message}</p>}
      <div className="overview-event-metrics">
        <MissingStockMetric key={selectedEventId} eventId={selectedEventId} eventName={events.find((event) => event.id === selectedEventId)?.name} />
        <Metric label="Invoice balance due" value={invoiceSummary ? money(invoiceSummary.dueMinor) : '—'} detail={invoiceDetail} loading={invoiceQuery.isPending} />
      </div>
    </section>

    <section className="panel audit-panel" aria-labelledby="event-activity-heading">
      <div className="panel-heading"><h2 id="event-activity-heading">Event activity</h2></div>
      {!selectedEventId && <p className="muted">Choose an event to see its stock, invoices, and payments.</p>}
      {auditQuery.isPending && selectedEventId && <LoadingState label="Loading event activity" layout="cards" count={4} className="audit-grid" />}
      {auditQuery.isError && <ErrorState title="Could not load event activity" message={auditQuery.error.message} onRetry={() => void auditQuery.refetch()} retrying={auditQuery.isFetching} />}
      {audit && <EventActivity audit={audit} loading={auditQuery.isFetching} onNext={(source, cursor) => setCursors((value) => ({ ...value, [source]: cursor }))} />}
    </section>
    </>}
    {section === 'user-access' && <AdminUserAccess />}
    {section === 'billing' && <AdminBilling events={events} />}
  </div>;
}

function Metric({ label, value, detail, onClick, dialog, disabled, loading }: {
  label: string; value: string; detail: string; onClick?: () => void; dialog?: boolean; disabled?: boolean; loading?: boolean
}) {
  const contents = <>
    <span className="metric-label">{label}</span>
    {loading ? <Skeleton className="skeleton-metric-value" /> : <span className="metric-value">{value}</span>}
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
    <Metric label="Missing items" value={report ? String(report.remainingQuantity) : '—'} detail={detail} loading={Boolean(eventId) && reportQuery.isPending}
      onClick={() => dialog.current?.showModal()} dialog disabled={!eventId} />
    <dialog ref={dialog} className="modal-card missing-stock-dialog" aria-labelledby={dialogTitle}>
      <div className="modal-heading">
        <div><h2 id={dialogTitle}>Missing items</h2>{eventName && <p className="muted">{eventName}</p>}</div>
        <button className="button button-secondary" type="button" onClick={() => dialog.current?.close()}>Close</button>
      </div>
      <div className="missing-stock-dialog-body">
        {reportQuery.isPending && <LoadingState label="Loading missing stock" />}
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

const commonUnits = new Map<string, readonly [string, string]>(
  ([['piece', 'pieces'], ['unit', 'units'], ['box', 'boxes'], ['set', 'sets']] as const).flatMap(([singular, plural]) => [
    [singular, [singular, plural]], [plural, [singular, plural]]
  ])
);
const paymentMethods: Record<string, string> = {
  UPI: 'UPI', CASH: 'Cash', BANK_TRANSFER: 'Bank transfer', CARD: 'Card', CHEQUE: 'Cheque'
};

function EventActivity({ audit, loading, onNext }: { audit: EventAudit; loading: boolean; onNext: (source: ActivitySource, cursor: string) => void }) {
  const { stock, invoices, payments } = audit;
  const items = new Map(stock.items.map((item) => [item.id, item]));
  function stockSubject(itemId: string, quantity: number, fallbackName?: string | null) {
    const item = items.get(itemId);
    const name = item?.name ?? fallbackName ?? 'Item unavailable';
    const unit = item?.unit ?? 'unit';
    const displayUnit = commonUnits.get(unit.toLowerCase())?.[quantity === 1 ? 0 : 1] ?? unit;
    return <>{quantity > 0 && <><strong className="activity-quantity">{quantity.toLocaleString('en-IN')} {displayUnit}</strong>{' '}</>}<strong>{name}</strong></>;
  }

  const trips = stock.trips.data.flatMap((trip) => {
    const action = trip.operation === 'LOAD' ? 'loaded' : 'unloaded';
    const suffix = trip.correctsTripId ? ' (corrected)' : '';
    const lines = trip.lines.flatMap((line) => [
      ...(line.quantity > 0 ? [{ itemId: line.itemId, quantity: line.quantity, action }] : []),
      ...(line.missingQuantity > 0 ? [{ itemId: line.itemId, quantity: line.missingQuantity, action: 'reported missing' }] : []),
      ...(line.damagedQuantity > 0 ? [{ itemId: line.itemId, quantity: line.damagedQuantity, action: 'reported damaged' }] : [])
    ]);
    return lines.map((line, index) => {
      const note = [
        index === 0 ? trip.correctionReason : '',
        line.action === 'unloaded' && trip.returnCreditTiming === 'EVENT_CLOSE' ? 'Held until close' : ''
      ].filter(Boolean).join(' · ');
      return <ActivityEntry key={`${trip.id}-${line.itemId}-${line.action}`} createdAt={trip.createdAt} actor={trip.actorDisplayName ?? null} note={note}>
        {stockSubject(line.itemId, line.quantity)} {line.action}{suffix}
      </ActivityEntry>;
    });
  });

  const updates = stock.movements.data.map((movement) => {
    const { action, quantity, note = '' } = describeEventMovement(movement);
    return {
      createdAt: movement.createdAt,
      entry: <ActivityEntry key={movement.id} createdAt={movement.createdAt} actor={movement.actorDisplayName ?? null} note={note}>
        {stockSubject(movement.itemId, quantity)} {action}
      </ActivityEntry>
    };
  });
  const reconciliation = stock.reconciliation;
  if (reconciliation) {
    const entries = reconciliation.lines.flatMap((line) => [
      ...(line.missingQuantity > 0 ? [{ line, quantity: line.missingQuantity, action: 'confirmed missing' }] : []),
      ...(line.damagedQuantity > 0 ? [{ line, quantity: line.damagedQuantity, action: 'confirmed damaged' }] : [])
    ]);
    const actor = reconciliation.actorDisplayName ?? null;
    const activity = entries.map(({ line, quantity, action }) => (
      <ActivityEntry key={`${reconciliation.id}-${line.itemId}-${line.locationId}-${action}`} createdAt={reconciliation.createdAt} actor={actor}>
        {stockSubject(line.itemId, quantity, line.itemName)} {action}
      </ActivityEntry>
    ));
    if (!activity.length) activity.push(<ActivityEntry key={reconciliation.id} createdAt={reconciliation.createdAt} actor={actor} note="No shortages to confirm">
      Reconciliation finalized
    </ActivityEntry>);
    updates.push(...activity.map((entry) => ({ createdAt: reconciliation.createdAt, entry })));
  }
  updates.sort((left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt));

  return <div className="audit-grid">
    <ActivityGroup title="Stock trips" cursor={stock.trips.pagination.nextCursor} loading={loading} onNext={(cursor) => onNext('tripAfter', cursor)}>{trips}</ActivityGroup>
    <ActivityGroup title="Stock updates" cursor={stock.movements.pagination.nextCursor} loading={loading} onNext={(cursor) => onNext('movementAfter', cursor)}>
      {updates.map(({ entry }) => entry)}
    </ActivityGroup>
    <ActivityGroup title="Invoices" cursor={invoices.pagination.nextCursor} loading={loading} onNext={(cursor) => onNext('invoiceAfter', cursor)}>
      {invoices.data.map((invoice) => <ActivityEntry key={invoice.id} createdAt={invoice.createdAt}>
        <strong>{invoice.invoiceNumber ?? (invoice.status === 'DRAFT' ? 'Invoice draft' : 'Issued invoice')}</strong>{' · '}
        {invoice.status === 'DRAFT' ? 'Not payable' : `Due ${money(invoice.dueMinor)}`}
        {invoice.creditedMinor > 0 && <> · <span>Waived {money(invoice.creditedMinor)}</span></>}
      </ActivityEntry>)}
    </ActivityGroup>
    <ActivityGroup title="Payments" cursor={payments.pagination.nextCursor} loading={loading} onNext={(cursor) => onNext('paymentAfter', cursor)}>
      {payments.data.map((payment) => <ActivityEntry key={payment.id} createdAt={payment.createdAt} note={payment.reference ? `Reference ${payment.reference}` : ''}>
        <strong className="activity-quantity">{money(payment.amountMinor)}</strong> received via{' '}
        <span>{paymentMethods[payment.paymentMethod] ?? payment.paymentMethod.replaceAll(/[_-]/g, ' ').toLowerCase()}</span>
      </ActivityEntry>)}
    </ActivityGroup>
  </div>;
}

function describeEventMovement(movement: EventAudit['stock']['movements']['data'][number]) {
  const quantity = Math.abs(movement.quantityDelta);
  switch (movement.operation) {
    case 'RESERVE': return { action: 'allocated', quantity: Math.abs(movement.reservedDelta ?? movement.quantityDelta) };
    case 'RELEASE': return { action: 'released from allocation', quantity: Math.abs(movement.reservedDelta ?? movement.quantityDelta) };
    case 'RETURN_RELEASE': return { action: 'released at event close', quantity };
    case 'RESTORE': return { action: 'restored', quantity, note: movement.reason };
    case 'LOAD': return { action: 'loaded', quantity: Math.abs(movement.outOnEventDelta || movement.reservedDelta || movement.quantityDelta) };
    case 'UNLOAD': return { action: 'unloaded', quantity: Math.abs(movement.outOnEventDelta || movement.quantityDelta) };
    case 'RECONCILIATION': {
      const outcomes = [
        movement.missingDelta ? `${movement.missingDelta} confirmed missing` : '',
        movement.damagedDelta ? `${movement.damagedDelta} confirmed damaged` : ''
      ].filter(Boolean);
      return { action: 'reconciled', quantity: Math.abs(movement.outOnEventDelta ?? 0), note: outcomes.join(' · ') };
    }
    default: return { action: movement.quantityDelta < 0 ? 'removed from stock' : movement.quantityDelta > 0 ? 'added to stock' : 'stock updated', quantity, note: movement.reason };
  }
}

function ActivityEntry({ createdAt, actor, note, children }: { createdAt: string; actor?: string | null; note?: string; children: ReactNode }) {
  return <li className="activity-entry">
    {children}
    {actor !== undefined && <> by {actor ? <strong>{actor}</strong> : 'an unknown user'}</>}
    {' '}<time dateTime={createdAt}>({dateTime(createdAt)})</time>
    {note && <span className="activity-meta"> · {note}</span>}
  </li>;
}

function ActivityGroup({ title, children, cursor, loading, onNext }: {
  title: string; children: ReactNode[]; cursor: string | null; loading: boolean; onNext: (cursor: string) => void
}) {
  const headingId = useId();
  return <section className="audit-card" aria-labelledby={headingId}>
    <h3 id={headingId}>{title}</h3>
    {children.length > 0 ? <ul className="activity-list">{children}</ul> : <p className="muted">No records yet.</p>}
    {cursor && <button className="button button-secondary" type="button" disabled={loading} onClick={() => onNext(cursor)}>Load next page</button>}
  </section>;
}
