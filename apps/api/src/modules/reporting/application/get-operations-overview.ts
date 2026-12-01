import type { EventRepository } from '../../events/application/event-repository.js';
import type { StockUnitOfWork } from '../../inventory/application/stock-unit-of-work.js';
import type { InvoiceRepository } from '../../billing/application/invoice-repository.js';

export async function getOperationsOverview(
  events: EventRepository,
  stock: StockUnitOfWork,
  invoices: InvoiceRepository
) {
  const [eventCount, stockBalances, invoiceFinancials] = await Promise.all([
    events.countAll(),
    stock.getBalanceSummary(),
    invoices.getFinancialSummary()
  ]);
  return {
    generatedAt: new Date().toISOString(),
    events: { count: eventCount },
    stock: stockBalances,
    invoices: invoiceFinancials
  };
}
