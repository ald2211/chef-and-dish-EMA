import { AppError } from '../../../shared/errors/app-error.js';
import type { CustomerRepository } from '../../customers/application/customer-repository.js';
import type { EventRepository } from '../../events/application/event-repository.js';
import type { StockUnitOfWork } from '../../inventory/application/stock-unit-of-work.js';
import type { Invoice, InvoiceLineRequest, NewInvoice } from '../domain/invoice.js';
import type { InvoiceRepository } from './invoice-repository.js';

export interface CreateInvoiceRequest {
  customerId: string;
  eventId?: string;
  lines: InvoiceLineRequest[];
  taxRateBps: number;
  actorClerkUserId: string;
}

function assertSafeAmount(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new AppError(422, 'INVOICE_AMOUNT_OUT_OF_RANGE', 'Invoice amounts exceed the supported range.');
  }
  return value;
}

function calculateRateAmount(amount: number, rateBps: number): number {
  const calculated = (BigInt(amount) * BigInt(rateBps) + 5000n) / 10000n;
  const result = Number(calculated);
  return assertSafeAmount(result);
}

export async function buildInvoiceDraft(
  request: CreateInvoiceRequest,
  customers: CustomerRepository,
  events: EventRepository,
  stock: StockUnitOfWork
): Promise<NewInvoice> {
  if (!(await customers.find(request.customerId))) {
    throw new AppError(404, 'CUSTOMER_NOT_FOUND', 'Customer not found.');
  }
  if (request.eventId && !(await events.findAccessibleById(request.eventId, 'ADMIN', request.actorClerkUserId))) {
    throw new AppError(404, 'EVENT_NOT_FOUND', 'Event not found.');
  }

  const lines: NewInvoice['lines'] = [];
  const billedShortageSources = new Set<string>();
  let subtotalMinor = 0;
  let discountMinor = 0;
  for (const line of request.lines) {
    if (line.shortageSource) {
      const eventId = request.eventId;
      if (!eventId) throw new AppError(422, 'SHORTAGE_EVENT_REQUIRED', 'Shortage charges require an event.');
      const sourceKey = `${line.shortageSource.itemId.toLowerCase()}:${line.shortageSource.locationId.toLowerCase()}`;
      if (billedShortageSources.has(sourceKey)) {
        throw new AppError(422, 'DUPLICATE_SHORTAGE_LINE', 'A confirmed shortage may appear only once per invoice.');
      }
      billedShortageSources.add(sourceKey);
      const reconciliation = await stock.findReconciliationByEvent(eventId);
      const source = reconciliation?.lines.find((entry) =>
        entry.itemId === line.shortageSource?.itemId.toLowerCase() &&
        entry.locationId === line.shortageSource?.locationId.toLowerCase()
      );
      if (!source || source.missingQuantity !== line.quantity) {
        throw new AppError(422, 'SHORTAGE_EXCEEDS_CONFIRMED_MISSING', 'Shortage quantity exceeds confirmed missing stock.');
      }
    }
    const gross = assertSafeAmount(line.quantity * line.unitRateMinor);
    const discount = calculateRateAmount(gross, line.discountRateBps);
    const net = assertSafeAmount(gross - discount);
    subtotalMinor = assertSafeAmount(subtotalMinor + net);
    discountMinor = assertSafeAmount(discountMinor + discount);
    lines.push({ ...line, lineSubtotalMinor: net, discountMinor: discount });
  }
  const taxMinor = calculateRateAmount(subtotalMinor, request.taxRateBps);
  const invoice: NewInvoice = {
    customerId: request.customerId,
    ...(request.eventId ? { eventId: request.eventId } : {}),
    lines,
    subtotalMinor,
    discountMinor,
    taxRateBps: request.taxRateBps,
    taxMinor,
    totalMinor: assertSafeAmount(subtotalMinor + taxMinor),
    createdByClerkUserId: request.actorClerkUserId
  };
  return invoice;
}

export async function createInvoiceDraft(
  request: CreateInvoiceRequest,
  invoices: InvoiceRepository,
  customers: CustomerRepository,
  events: EventRepository,
  stock: StockUnitOfWork
): Promise<Invoice> {
  const invoice = await buildInvoiceDraft(request, customers, events, stock);
  return invoices.createDraft(invoice);
}
