import { getAuth } from '@clerk/express';
import { Router, type Request } from 'express';
import { z } from 'zod';
import { container } from '../../../container/register.js';
import { env } from '../../../shared/config/env.js';
import { AppError } from '../../../shared/errors/app-error.js';
import { resolveIdentity } from '../../identity/application/resolve-identity.js';
import type { IdentityUser } from '../../identity/domain/user.js';
import { MongooseUserRepository } from '../../identity/infrastructure/mongoose-user-repository.js';
import { MongooseEventRepository } from '../../events/infrastructure/mongoose-event-repository.js';
import type { StockUnitOfWork } from '../../inventory/application/stock-unit-of-work.js';
import { MongooseItemRepository } from '../../inventory/infrastructure/mongoose-item-repository.js';
import { MongooseInvoiceRepository } from '../../billing/infrastructure/mongoose-invoice-repository.js';
import { MongooseWorkerLedgerRepository } from '../../workforce/infrastructure/mongoose-worker-ledger-repository.js';
import { getEventAudit } from '../application/get-event-audit.js';
import { getOperationsOverview } from '../application/get-operations-overview.js';

export const reportingRouter = Router();
const users = new MongooseUserRepository();
const events = new MongooseEventRepository();
const stock = container.resolve<StockUnitOfWork>('stockUnitOfWork');
const items = new MongooseItemRepository();
const invoices = new MongooseInvoiceRepository();
const workerLedger = new MongooseWorkerLedgerRepository();
const eventIdSchema = z.string().regex(/^[0-9a-fA-F]{24}$/).transform((id) => id.toLowerCase());
const overviewQuery = z.object({}).strict();
const eventAuditQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  tripAfter: eventIdSchema.optional(),
  movementAfter: eventIdSchema.optional(),
  invoiceAfter: eventIdSchema.optional(),
  paymentAfter: eventIdSchema.optional(),
  ledgerAfter: eventIdSchema.optional()
}).strict();

async function authenticatedAdmin(request: Request): Promise<IdentityUser> {
  if (!env.clerkConfigured) throw new AppError(503, 'AUTH_NOT_CONFIGURED', 'Authentication is not configured.');
  const { userId } = getAuth(request);
  if (!userId) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication is required.');
  const actor = await resolveIdentity(userId, env.initialAdminClerkUserIds, users);
  if (actor.role !== 'ADMIN') throw new AppError(403, 'ADMIN_REQUIRED', 'Administrator access is required.');
  return actor;
}

reportingRouter.get('/overview', async (request, response) => {
  await authenticatedAdmin(request);
  overviewQuery.parse(request.query);
  const overview = await getOperationsOverview(events, stock, invoices, workerLedger);
  response.status(200).json({ data: overview });
});

reportingRouter.get('/events/:eventId/audit', async (request, response) => {
  const actor = await authenticatedAdmin(request);
  const eventId = eventIdSchema.parse(request.params.eventId);
  const query = eventAuditQuery.parse(request.query);
  const audit = await getEventAudit({
    eventId,
    clerkUserId: actor.clerkUserId,
    limit: query.limit,
    ...(query.tripAfter ? { tripAfter: query.tripAfter } : {}),
    ...(query.movementAfter ? { movementAfter: query.movementAfter } : {}),
    ...(query.invoiceAfter ? { invoiceAfter: query.invoiceAfter } : {}),
    ...(query.paymentAfter ? { paymentAfter: query.paymentAfter } : {}),
    ...(query.ledgerAfter ? { ledgerAfter: query.ledgerAfter } : {})
  }, events, stock, invoices, workerLedger, users, items);
  response.status(200).json({ data: audit });
});
