import { useId, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { useAuth } from '@clerk/react';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowUpRight, ChevronRight, PackageCheck, PackageMinus, PackageSearch } from 'lucide-react';
import { apiRequest, dashboardInsightsResponseSchema, eventAuditResponseSchema, eventMissingStockResponseSchema, eventsResponseSchema, overviewResponseSchema, type EventAudit, type EventMissingStock, type EventSummary } from '../../shared/api.js';
import { ErrorState, LoadingState } from '../../shared/components/data-state.js';
import { ModalCloseButton } from '../../shared/components/modal.js';
import { RefreshButton } from '../../shared/components/tooltip.js';
import { Button, Skeleton } from '../../shared/components/ui.js';
import { formatStockQuantity } from '../inventory/stock-quantity.js';
import { AdminBilling } from './billing.js';
import { AdminUserAccess } from './user-access.js';
import { OverviewEventPicker } from './overview-event-picker.js';
import { DashboardChartHeading, DashboardInsightsPanel } from './dashboard-insights.js';
import type { DashboardEventTab } from './events.js';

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

export function AdminDashboard({ section, invoiceEventId, onSelect, onOpenEvent }: {
  section: AdminSection; invoiceEventId: string | undefined; onSelect: (section: AdminSection, invoiceEventId?: string) => void;
  onOpenEvent: (id: string, tab: DashboardEventTab) => void;
}) {
  const { getToken } = useAuth();
  const queryClient = useQueryClient();
  const [selectedEvent, setSelectedEvent] = useState<EventSummary | null>(null);
  const selectedEventId = selectedEvent?.id ?? '';
  const [cursors, setCursors] = useState(initialActivityCursors);

  const overviewQuery = useQuery({
    queryKey: ['reports', 'overview'],
    queryFn: async () => apiRequest('/reports/overview', requireToken(await getToken()), overviewResponseSchema)
  });
  const insightsQuery = useQuery({
    queryKey: ['reports', 'dashboard'],
    enabled: section === 'overview',
    queryFn: async ({ signal }) => apiRequest('/reports/dashboard', requireToken(await getToken()), dashboardInsightsResponseSchema, { signal })
  });
  const eventsQuery = useQuery({
    queryKey: ['events', 'billing'],
    enabled: section === 'billing',
    queryFn: async ({ signal }) => apiRequest('/events', requireToken(await getToken()), eventsResponseSchema, { signal })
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
  const events = eventsQuery.data?.data ?? (selectedEvent ? [selectedEvent] : []);
  const audit = auditQuery.data?.data;
  const invoiceSummary = selectedEventId ? audit?.invoiceSummary : overview?.invoices;
  const invoiceQuery = selectedEventId ? auditQuery : overviewQuery;
  const invoiceDetail = invoiceSummary
    ? `${invoiceSummary.issuedCount} issued ${invoiceSummary.issuedCount === 1 ? 'invoice' : 'invoices'} · ${selectedEventId ? 'Selected event' : 'All invoices'}`
    : invoiceQuery.isPending ? 'Loading balance…' : 'Balance unavailable';

  return <div className="dashboard-grid">
    {section === 'overview' && <>
    <section className="section-heading">
      <div><p className="eyebrow">ADMIN WORKSPACE</p><h1>Operations overview</h1></div>
      <RefreshButton label="Refresh overview" refreshing={overviewQuery.isFetching || insightsQuery.isFetching || auditQuery.isFetching}
        onRefresh={() => void queryClient.invalidateQueries({ predicate: (query) => query.queryKey[0] === 'reports' || query.queryKey[0] === 'events' })} />
    </section>

    <section className="overview-totals" aria-label="Operations totals">
      {overviewQuery.isPending && <LoadingState label="Loading operations totals" layout="metrics" count={4} className="overview-workspace-metrics" />}
      {overviewQuery.isError && <ErrorState title="Could not load operations totals" message={overviewQuery.error.message} onRetry={() => void overviewQuery.refetch()} retrying={overviewQuery.isFetching} />}
      {overview && <div className="overview-workspace-metrics">
        <Metric label="Events" value={String(overview.events.count)} detail="View events" onClick={() => onSelect('events')} />
        <Metric label="Available stock" value={String(overview.stock.available)} detail="View stock management" onClick={() => onSelect('stock-management')} />
        <Metric label="Out on event" value={String(overview.stock.outOnEvent)} detail="Units out or awaiting event close" />
        <Metric label="Confirmed missing" value={String(overview.stock.missing)} detail="Pending restore across all events" />
      </div>}
      <OverviewEventPicker value={audit?.event ?? selectedEvent} onChange={(event) => { setSelectedEvent(event); setCursors(initialActivityCursors); }} />
      <div className="overview-event-metrics">
        <MissingStockMetric key={selectedEventId} eventId={selectedEventId} eventName={audit?.event.name ?? selectedEvent?.name} stockItems={audit?.stock.items} />
        <Metric label="Invoice balance due" value={invoiceSummary ? money(invoiceSummary.dueMinor) : '—'} detail={invoiceDetail} loading={invoiceQuery.isPending}
          onClick={() => onSelect('billing', selectedEventId)} />
      </div>
    </section>

    <section className="panel audit-panel" aria-labelledby="event-activity-heading">
      <div className="panel-heading"><h2 id="event-activity-heading">Event activity</h2></div>
      {!selectedEventId && <p className="muted">Choose an event to see its stock, invoices, and payments.</p>}
      {auditQuery.isPending && selectedEventId && <LoadingState label="Loading event activity" layout="cards" count={4} className="audit-grid" />}
      {auditQuery.isError && <ErrorState title="Could not load event activity" message={auditQuery.error.message} onRetry={() => void auditQuery.refetch()} retrying={auditQuery.isFetching} />}
      {audit && <EventActivity audit={audit} loading={auditQuery.isFetching} onNext={(source, cursor) => setCursors((value) => ({ ...value, [source]: cursor }))} />}
    </section>

    {insightsQuery.isPending && <LoadingState label="Loading dashboard insights" layout="cards" count={3} />}
    {insightsQuery.isError && <ErrorState title="Could not load dashboard insights" message="The schedule and payment charts could not be loaded."
      onRetry={() => void insightsQuery.refetch()} retrying={insightsQuery.isFetching} />}
    {insightsQuery.data && <DashboardInsightsPanel insights={insightsQuery.data.data} onOpenEvent={onOpenEvent}
      onViewEvents={() => onSelect('events')} onViewUsers={() => onSelect('user-access')} />}
    </>}
    {section === 'user-access' && <AdminUserAccess />}
    {section === 'billing' && <AdminBilling events={events} invoiceEventId={invoiceEventId} />}
  </div>;
}

function Metric({ label, value, detail, onClick, loading }: {
  label: string; value: string; detail: string; onClick?: () => void; loading?: boolean
}) {
  const contents = <>
    <span className="metric-label">{label}</span>
    {loading ? <Skeleton className="skeleton-metric-value" /> : <span className="metric-value">{value}</span>}
    <span className="metric-detail">{detail}</span>
  </>;
  if (!onClick) return <article className="metric-card">{contents}</article>;
  return <button type="button" className="metric-card overview-metric-action" onClick={onClick}>
    <ArrowUpRight size={16} aria-hidden="true" />
    {contents}
  </button>;
}

function isMissingStockBackdrop(event: MouseEvent<HTMLDialogElement>) {
  if (event.target !== event.currentTarget) return false;
  const bounds = event.currentTarget.getBoundingClientRect();
  return event.clientX < bounds.left || event.clientX >= bounds.right || event.clientY < bounds.top || event.clientY >= bounds.bottom;
}

function MissingStockMetric({ eventId, eventName, stockItems = [] }: { eventId: string; eventName: string | undefined; stockItems: EventAudit['stock']['items'] | undefined }) {
  const { getToken } = useAuth();
  const dialog = useRef<HTMLDialogElement>(null);
  const startedOnBackdrop = useRef(false);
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
  const units = new Map(stockItems.map((item) => [item.id, item.unit]));
  const restorations = new Map<string, ReactNode[]>();
  const reports = history.flatMap((entry) => {
    const role = entry.actorRole === 'ADMIN' ? 'Admin' : entry.actorRole === 'DRIVER' ? 'Driver' : null;
    const actorRole = role && (entry.actorRoleIsCurrent ? `Current role: ${role}` : role);
    const action = { REPORTED: 'reported missing', CORRECTED: 'reported missing after correction', CONFIRMED: 'confirmed missing', RESTORED: 'restored' }[entry.type];
    return entry.items.flatMap((item, index) => {
      const line = <ActivityEntry key={`${entry.type}-${entry.id}-${item.itemId}`} createdAt={entry.createdAt}
        actor={entry.actorDisplayName} actorRole={actorRole} note={index === 0 ? entry.reason : null}>
        <StockActivitySubject quantity={item.quantity} name={item.itemName ?? 'Unknown item'} unit={units.get(item.itemId)} /> {action}
      </ActivityEntry>;
      if (entry.type !== 'RESTORED') return [line];
      const itemRestorations = restorations.get(item.itemId) ?? [];
      itemRestorations.push(line);
      restorations.set(item.itemId, itemRestorations);
      return [];
    });
  });
  const confirmed = report?.status === 'CONFIRMED';
  const chartItems = report ? [...report.items].sort((left, right) => right.missingQuantity - left.missingQuantity).slice(0, 6) : [];
  const maxMissing = Math.max(1, ...chartItems.map(({ missingQuantity }) => missingQuantity));
  const loading = Boolean(eventId) && reportQuery.isPending;
  const counts = [
    { label: 'Total missing', value: report && report.remainingQuantity + report.restoredQuantity, Icon: PackageMinus },
    { label: 'Restored', value: report?.restoredQuantity, Icon: PackageCheck },
    { label: 'Pending restore', value: report?.remainingQuantity, Icon: PackageSearch }
  ];
  const detail = !eventId ? 'Choose an event above'
    : report ? confirmed ? null : 'Reported before reconciliation'
    : reportQuery.isError ? 'Unavailable · View details' : null;

  return <>
    <button className="metric-card overview-metric-action missing-stock-metric" type="button" disabled={!eventId} aria-haspopup="dialog"
      aria-busy={loading} onClick={() => dialog.current?.showModal()}>
      <ChevronRight size={16} aria-hidden="true" />
      <span className="metric-label">Missing items</span>
      <span className="missing-stock-counts missing-stock-summary">
        {counts.map(({ label, value, Icon }) => <span className="missing-stock-count" key={label}>
          <span className="missing-stock-count-label"><Icon size={14} aria-hidden="true" />{label}</span>
          {loading ? <Skeleton className="missing-stock-count-loading" /> : <strong>{value?.toLocaleString('en-IN') ?? '—'}</strong>}
        </span>)}
      </span>
      {detail && <span className="metric-detail">{detail}</span>}
    </button>
    <dialog ref={dialog} className="modal-card missing-stock-dialog" aria-labelledby={dialogTitle}
      onPointerDown={(event) => { startedOnBackdrop.current = isMissingStockBackdrop(event); }}
      onClick={(event) => {
        if (startedOnBackdrop.current && isMissingStockBackdrop(event)) event.currentTarget.close();
        startedOnBackdrop.current = false;
      }}>
      <div className="modal-heading">
        <div><h2 id={dialogTitle}>Missing items</h2>{eventName && <p className="muted">{eventName}</p>}</div>
        <ModalCloseButton onClick={() => dialog.current?.close()} />
      </div>
      <div className="missing-stock-dialog-body" role="region" aria-label="Missing item details" tabIndex={0}>
        {reportQuery.isPending && <LoadingState label="Loading missing stock" />}
        {reportQuery.isError && !report && <div role="alert"><p className="error-message">Could not load missing stock.</p><button type="button" className="button button-secondary" onClick={() => void reportQuery.refetch()}>Try again</button></div>}
        {report && <>
          {history.length === 0 && report.items.length === 0 && <p className="muted">No missing items recorded for this event.</p>}
          {report.items.length > 0 && <section className="missing-stock-history" aria-label="Item balances and billing">
            <h3>{confirmed ? 'Item balances and billing' : 'Reported item balances'}</h3>
            {!confirmed && <p className="muted">Counts are based on reports until reconciliation is finalized.</p>}
            {confirmed && report.items.some((item) => item.invoices.length > 0) && <p className="muted">Payment amounts apply to the entire linked invoice.</p>}
            <DashboardChartHeading title="Missing stock by item" heading="h4" explanation={confirmed
              ? 'Each bar shows the confirmed missing quantity for one item. The solid portion is restored, and the striped portion is pending restore. Select an item to see its details.'
              : 'Each bar shows the quantity currently reported missing for one item. Reconciliation confirms the final counts. Select an item to see its details.'} />
            <div className="dashboard-missing-chart" role="group" aria-label={report.items.length > chartItems.length ? 'Six items with the most missing stock' : 'Missing stock by item'}>
              {chartItems.map((item) => <Button key={item.itemId} variant="ghost" onClick={() => {
                const details = document.getElementById(`${dialogTitle}-item-${item.itemId}`);
                details?.focus();
              }}>
                <strong>{item.itemName ?? 'Unknown item'}</strong>
                <span className="dashboard-missing-track" aria-hidden="true">
                  <span className="dashboard-positive-bar" style={{ width: `${item.restoredQuantity / maxMissing * 100}%` }} />
                  <span className="dashboard-secondary-bar" style={{ width: `${item.remainingQuantity / maxMissing * 100}%` }} />
                </span>
                <small>{confirmed
                  ? `${item.missingQuantity.toLocaleString('en-IN')} missing · ${item.restoredQuantity.toLocaleString('en-IN')} restored · ${item.remainingQuantity.toLocaleString('en-IN')} pending restore`
                  : `${item.missingQuantity.toLocaleString('en-IN')} reported missing`}</small>
              </Button>)}
            </div>
            <ul className="missing-stock-list">{report.items.map((item) => <li key={item.itemId} id={`${dialogTitle}-item-${item.itemId}`} tabIndex={-1}>
              <h4>{item.itemName ?? 'Unknown item'}</h4>
              <dl className="missing-stock-counts">
                <div><dt>Missing</dt><dd>{item.missingQuantity.toLocaleString('en-IN')}</dd></div>
                <div><dt>Restored</dt><dd>{item.restoredQuantity.toLocaleString('en-IN')}</dd></div>
                <div><dt>Pending restore</dt><dd>{item.remainingQuantity.toLocaleString('en-IN')}</dd></div>
              </dl>
              {restorations.has(item.itemId) && <ol className="activity-list" aria-label="Restorations">{restorations.get(item.itemId)}</ol>}
              {confirmed && item.invoices.length === 0 && <p className="muted">No issued shortage invoice</p>}
              {item.invoices.map((invoice) => <MissingStockInvoice key={invoice.id} invoice={invoice} />)}
            </li>)}</ul>
          </section>}
          {reports.length > 0 && <section className="missing-stock-history" aria-label="Missing stock history">
            <h3>History</h3>
            <ol className="activity-list">{reports}</ol>
          </section>}
          {reportQuery.hasNextPage && <button className="button button-secondary missing-stock-more" type="button" disabled={reportQuery.isFetchingNextPage} onClick={() => void reportQuery.fetchNextPage()}>{reportQuery.isFetchingNextPage ? 'Loading…' : 'Load more history'}</button>}
          {reportQuery.isFetchNextPageError && <p className="error-message" role="alert">Could not load more history. Try again.</p>}
          {reportQuery.isRefetchError && !reportQuery.isFetchNextPageError && <p className="error-message" role="alert">Could not refresh these counts. <button className="text-button" type="button" onClick={() => void reportQuery.refetch()}>Try again</button></p>}
        </>}
      </div>
    </dialog>
  </>;
}

function MissingStockInvoice({ invoice }: { invoice: EventMissingStock['items'][number]['invoices'][number] }) {
  const label = invoice.invoiceNumber ? `Invoice ${invoice.invoiceNumber}` : 'Issued invoice';
  const total = invoice.totalMinor ?? invoice.paidMinor + invoice.creditedMinor + invoice.dueMinor;
  const recorded = { PAYMENT: 0, WAIVER: 0 };
  for (const entry of invoice.activity) recorded[entry.type] += entry.amountMinor;
  const paid = recorded.PAYMENT <= invoice.paidMinor ? recorded.PAYMENT : 0;
  const waived = recorded.WAIVER <= invoice.creditedMinor ? recorded.WAIVER : 0;
  return <ul className="activity-list missing-stock-billing" aria-label={label}>
    <ActivityEntry createdAt={invoice.createdAt}>
      <strong>{label}</strong> totals <strong className="activity-quantity">{money(total)}</strong>
      {invoice.createdAt && <> · Created{invoice.createdByDisplayName && <> by <strong>{invoice.createdByDisplayName}</strong></>}</>}
    </ActivityEntry>
    {invoice.activity.filter((entry) => entry.type === 'PAYMENT' ? paid > 0 : waived > 0).map((entry) => (
      <ActivityEntry key={`${entry.type}-${entry.id}`} createdAt={entry.createdAt}>
        <strong className="activity-quantity">{money(entry.amountMinor)}</strong> {entry.type === 'PAYMENT' ? 'payment received' : 'waived'} for <strong>{label}</strong>
        {entry.actorDisplayName && <> · Recorded by <strong>{entry.actorDisplayName}</strong></>}
      </ActivityEntry>
    ))}
    {invoice.paidMinor > paid && <li className="activity-entry"><strong>{money(invoice.paidMinor - paid)}</strong> {paid > 0 ? 'in other payments received' : 'payment received'}</li>}
    {invoice.paidMinor === 0 && <li className="activity-entry">No payment received</li>}
    {invoice.creditedMinor > waived && <li className="activity-entry"><strong>{money(invoice.creditedMinor - waived)}</strong> {waived > 0 ? 'in other waivers' : 'waived'}</li>}
    <li className="activity-entry">Balance due <strong>{money(invoice.dueMinor)}</strong></li>
  </ul>;
}

const paymentMethods: Record<string, string> = {
  UPI: 'UPI', CASH: 'Cash', BANK_TRANSFER: 'Bank transfer', CARD: 'Card', CHEQUE: 'Cheque'
};

function StockActivitySubject({ quantity, name, unit }: { quantity: number | null; name: string; unit: string | undefined }) {
  return <>{quantity !== null && <><strong className="activity-quantity">{formatStockQuantity(quantity, unit)}</strong>{' '}</>}<strong>{name}</strong></>;
}

function EventActivity({ audit, loading, onNext }: { audit: EventAudit; loading: boolean; onNext: (source: ActivitySource, cursor: string) => void }) {
  const { stock, invoices, payments } = audit;
  const items = new Map(stock.items.map((item) => [item.id, item]));
  function stockSubject(itemId: string, quantity: number, fallbackName?: string | null) {
    const item = items.get(itemId);
    return <StockActivitySubject quantity={quantity > 0 ? quantity : null} name={item?.name ?? fallbackName ?? 'Item unavailable'} unit={item?.unit} />;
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

function ActivityEntry({ createdAt, actor, actorRole, note, children }: { createdAt?: string | undefined; actor?: string | null; actorRole?: string | null; note?: string | null; children: ReactNode }) {
  return <li className="activity-entry">
    {children}
    {actor !== undefined && <> by {actor ? <strong>{actor}</strong> : 'an unknown user'}</>}
    {actorRole && <span className="activity-meta"> ({actorRole})</span>}
    {createdAt && <> <time dateTime={createdAt}>({dateTime(createdAt)})</time></>}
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
