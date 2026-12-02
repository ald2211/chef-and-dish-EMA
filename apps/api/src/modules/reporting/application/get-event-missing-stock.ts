import { AppError } from '../../../shared/errors/app-error.js';
import type { EventRepository } from '../../events/application/event-repository.js';
import type { UserRepository } from '../../identity/application/user-repository.js';
import type { ItemRepository } from '../../inventory/application/item-repository.js';
import type { StockUnitOfWork } from '../../inventory/application/stock-unit-of-work.js';
import type { StockHistoryPosition } from '../../inventory/domain/stock.js';
import type { InvoiceRepository } from '../../billing/application/invoice-repository.js';
import type { UserRole } from '../../identity/domain/user.js';

interface HistoryRecord extends StockHistoryPosition {
  type: 'REPORTED' | 'CORRECTED' | 'CONFIRMED' | 'RESTORED';
  actorClerkUserId: string;
  actorRole: UserRole | undefined;
  reason: string | null;
  items: { itemId: string; quantity: number }[];
}

interface InvoiceActivityEntry {
  id: string;
  type: 'PAYMENT' | 'WAIVER';
  amountMinor: number;
  createdAt: string;
  actorDisplayName: string | null;
}

const invoiceActivityLimit = 100;

function newestFirst(left: StockHistoryPosition, right: StockHistoryPosition): number {
  return right.createdAt.localeCompare(left.createdAt) || right.id.localeCompare(left.id);
}

export async function getEventMissingStock(
  query: { eventId: string; clerkUserId: string; limit: number; after?: StockHistoryPosition },
  events: Pick<EventRepository, 'findAccessibleById'>,
  stock: Pick<StockUnitOfWork, 'listOutstandingForEvent' | 'findReconciliationByEvent' | 'getRestorationsForEvent' | 'listMissingReportsForEvent'>,
  items: Pick<ItemRepository, 'listByIds'>,
  users: Pick<UserRepository, 'findByClerkUserIds'>,
  invoices: Pick<InvoiceRepository, 'listIssuedShortageInvoices' | 'listInvoiceActivity'>
) {
  const { eventId, clerkUserId, limit, after } = query;
  if (!await events.findAccessibleById(eventId, 'ADMIN', clerkUserId)) {
    throw new AppError(404, 'EVENT_NOT_FOUND', 'Event not found.');
  }

  // Read reconciliation after outstanding stock so a concurrent finalization takes precedence.
  const outstanding = await stock.listOutstandingForEvent(eventId);
  const reconciliation = await stock.findReconciliationByEvent(eventId);
  const lines = reconciliation?.lines ?? outstanding.map((line) => ({
    itemId: line.itemId, missingQuantity: line.reportedMissingQuantity
  }));
  const missingByItem = new Map<string, number>();
  for (const { itemId, missingQuantity } of lines) {
    if (missingQuantity > 0) missingByItem.set(itemId, (missingByItem.get(itemId) ?? 0) + missingQuantity);
  }
  const hasConfirmedMissing = Boolean(reconciliation && missingByItem.size > 0);
  const [restorations, reports, shortageInvoices] = await Promise.all([
    hasConfirmedMissing ? stock.getRestorationsForEvent(eventId, limit + 1, after) : { restoredByItem: [], movements: [] },
    stock.listMissingReportsForEvent(eventId, limit + 1, after),
    hasConfirmedMissing ? invoices.listIssuedShortageInvoices(eventId) : []
  ]);
  const restoredByItem = new Map(restorations.restoredByItem.map((entry) => [entry.itemId, entry.quantity]));
  const history: HistoryRecord[] = reports.map((trip) => {
    const quantities = new Map(trip.lines.filter((line) => (line.missingQuantity ?? 0) > 0).map((line) => [line.itemId, line.missingQuantity ?? 0]));
    for (const line of trip.previousLines) {
      if ((line.missingQuantity ?? 0) > 0 && !quantities.has(line.itemId)) quantities.set(line.itemId, 0);
    }
    return {
      id: trip.id, createdAt: trip.createdAt, actorClerkUserId: trip.actorClerkUserId, actorRole: trip.actorRole,
      type: trip.correctsTripId ? 'CORRECTED' : 'REPORTED', reason: trip.correctionReason ?? null,
      items: [...quantities].map(([itemId, quantity]) => ({ itemId, quantity }))
    };
  });
  if (reconciliation && hasConfirmedMissing && (!after || newestFirst(reconciliation, after) > 0)) {
    history.push({
      id: reconciliation.id, createdAt: reconciliation.createdAt, type: 'CONFIRMED',
      actorClerkUserId: reconciliation.actorClerkUserId, actorRole: 'ADMIN', reason: null,
      items: [...missingByItem].map(([itemId, quantity]) => ({ itemId, quantity }))
    });
  }
  for (const movement of restorations.movements) {
    history.push({
      id: movement.id, createdAt: movement.createdAt, type: 'RESTORED',
      actorClerkUserId: movement.actorClerkUserId, actorRole: 'ADMIN', reason: movement.reason,
      items: [{ itemId: movement.itemId, quantity: movement.quantityDelta }]
    });
  }
  history.sort(newestFirst);
  const historyPage = history.slice(0, limit);
  const last = history.length > limit ? historyPage.at(-1) : undefined;
  const historyItemIds = historyPage.flatMap((record) => record.items.map((item) => item.itemId));
  const confirmedSources = new Set(reconciliation?.lines.filter((line) => line.missingQuantity > 0)
    .map((line) => `${line.itemId}:${line.locationId}`));
  const linkedInvoices = shortageInvoices.map((invoice) => ({ invoice, sources: new Set(invoice.lines.flatMap(({ shortageSource }) => shortageSource &&
      confirmedSources.has(`${shortageSource.itemId}:${shortageSource.locationId}`) ? [shortageSource.itemId] : []))
  })).filter(({ sources }) => sources.size > 0);
  const invoiceIdsWithActivity = linkedInvoices.filter(({ invoice }) => invoice.paidMinor > 0 || invoice.creditedMinor > 0).map(({ invoice }) => invoice.id);
  const [catalog, invoiceActivity] = await Promise.all([
    items.listByIds([...new Set([...missingByItem.keys(), ...historyItemIds])]),
    invoiceIdsWithActivity.length ? invoices.listInvoiceActivity(invoiceIdsWithActivity, invoiceActivityLimit) : { payments: [], creditNotes: [] }
  ]);
  const { payments, creditNotes } = invoiceActivity;
  const actorIds = [...new Set([
    ...historyPage.map((record) => record.actorClerkUserId),
    ...linkedInvoices.map(({ invoice }) => invoice.createdByClerkUserId),
    ...payments.map((payment) => payment.recordedByClerkUserId),
    ...creditNotes.map((note) => note.recordedByClerkUserId)
  ])];
  const profiles = actorIds.length ? await users.findByClerkUserIds(actorIds) : [];
  const names = new Map(catalog.map((item) => [item.id, item.name]));
  const actors = new Map(profiles.map((profile) => [profile.clerkUserId, profile]));
  function actorName(id: string) {
    const actor = actors.get(id);
    return actor?.displayName && actor.displayName !== actor.emailAddress ? actor.displayName : null;
  }
  const activityByInvoice = new Map<string, InvoiceActivityEntry[]>();
  const records = [
    ...payments.map((payment) => ({ ...payment, type: 'PAYMENT' as const })),
    ...creditNotes.map((note) => ({ ...note, type: 'WAIVER' as const }))
  ].sort((left, right) => -newestFirst(left, right));
  for (const { invoiceId, id, type, amountMinor, createdAt, recordedByClerkUserId } of records) {
    const activity = activityByInvoice.get(invoiceId) ?? [];
    activity.push({ id, type, amountMinor, createdAt, actorDisplayName: actorName(recordedByClerkUserId) });
    activityByInvoice.set(invoiceId, activity);
  }
  const billingByItem = new Map<string, {
    id: string; invoiceNumber: string | null; totalMinor: number; paidMinor: number; creditedMinor: number; dueMinor: number;
    createdAt: string; createdByDisplayName: string | null; activity: InvoiceActivityEntry[];
  }[]>();
  for (const { invoice, sources } of linkedInvoices) {
    const summary = {
      id: invoice.id, invoiceNumber: invoice.invoiceNumber ?? null, totalMinor: invoice.totalMinor,
      paidMinor: invoice.paidMinor, creditedMinor: invoice.creditedMinor, dueMinor: invoice.dueMinor,
      createdAt: invoice.createdAt, createdByDisplayName: actorName(invoice.createdByClerkUserId),
      activity: activityByInvoice.get(invoice.id) ?? []
    };
    for (const itemId of sources) {
      const billing = billingByItem.get(itemId) ?? [];
      billing.push(summary);
      billingByItem.set(itemId, billing);
    }
  }
  const missingItems = [...missingByItem].map(([itemId, missingQuantity]) => {
    const restoredQuantity = restoredByItem.get(itemId) ?? 0;
    return { itemId, itemName: names.get(itemId) ?? null, missingQuantity, restoredQuantity,
      remainingQuantity: missingQuantity - restoredQuantity, invoices: billingByItem.get(itemId) ?? [] };
  });

  return {
    status: reconciliation ? 'CONFIRMED' as const : 'REPORTED' as const,
    remainingQuantity: missingItems.reduce((sum, item) => sum + item.remainingQuantity, 0),
    restoredQuantity: missingItems.reduce((sum, item) => sum + item.restoredQuantity, 0),
    items: missingItems,
    history: {
      data: historyPage.map(({ actorClerkUserId, actorRole, items: recordItems, ...record }) => {
        const actor = actors.get(actorClerkUserId);
        return {
          ...record,
          actorDisplayName: actorName(actorClerkUserId),
          actorRole: actorRole ?? actor?.role ?? null,
          actorRoleIsCurrent: !actorRole && Boolean(actor?.role),
          items: recordItems.map((item) => ({ ...item, itemName: names.get(item.itemId) ?? null }))
        };
      }),
      pagination: { nextCursor: last ? `${last.createdAt}~${last.id}` : null }
    }
  };
}
