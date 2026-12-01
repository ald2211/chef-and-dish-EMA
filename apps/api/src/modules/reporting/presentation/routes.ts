import { getAuth } from '@clerk/express';
import { Router, type Request } from 'express';
import { z } from 'zod';
import { container } from '../../../container/register.js';
import { env } from '../../../shared/config/env.js';
import { AppError } from '../../../shared/errors/app-error.js';
import { resolveIdentity } from '../../identity/application/resolve-identity.js';
import type { AuthorizedIdentityUser } from '../../identity/domain/user.js';
import { MongooseUserRepository } from '../../identity/infrastructure/mongoose-user-repository.js';
import { MongooseEventRepository } from '../../events/infrastructure/mongoose-event-repository.js';
import type { StockUnitOfWork } from '../../inventory/application/stock-unit-of-work.js';
import { MongooseItemRepository } from '../../inventory/infrastructure/mongoose-item-repository.js';
import { MongooseInvoiceRepository } from '../../billing/infrastructure/mongoose-invoice-repository.js';
import { getEventAudit } from '../application/get-event-audit.js';
import { getEventMissingStock } from '../application/get-event-missing-stock.js';
import { getOperationsOverview } from '../application/get-operations-overview.js';

export const reportingRouter = Router();
const users = new MongooseUserRepository();
const events = new MongooseEventRepository();
const stock = container.resolve<StockUnitOfWork>('stockUnitOfWork');
const items = new MongooseItemRepository();
const invoices = new MongooseInvoiceRepository();
const eventIdSchema = z.string().regex(/^[0-9a-fA-F]{24}$/).transform((id) => id.toLowerCase());
const overviewQuery = z.object({}).strict();
const eventAuditQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  tripAfter: eventIdSchema.optional(),
  movementAfter: eventIdSchema.optional(),
  movementView: z.literal('activity').optional(),
  invoiceAfter: eventIdSchema.optional(),
  paymentAfter: eventIdSchema.optional()
}).strict();
const eventMissingStockQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  after: z.string().transform((value) => {
    const [createdAt, id, extra] = value.split('~');
    return extra === undefined ? { createdAt, id } : null;
  }).pipe(z.object({ createdAt: z.iso.datetime({ precision: 3 }), id: eventIdSchema })).optional()
}).strict();

async function authenticatedAdmin(request: Request): Promise<AuthorizedIdentityUser> {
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
  const overview = await getOperationsOverview(events, stock, invoices);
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
    ...(query.movementView ? { movementView: query.movementView } : {}),
    ...(query.invoiceAfter ? { invoiceAfter: query.invoiceAfter } : {}),
    ...(query.paymentAfter ? { paymentAfter: query.paymentAfter } : {})
  }, events, stock, invoices, users, items);
  response.status(200).json({ data: audit });
});

reportingRouter.get('/events/:eventId/missing-stock', async (request, response) => {
  const actor = await authenticatedAdmin(request);
  const eventId = eventIdSchema.parse(request.params.eventId);
  const { limit, after } = eventMissingStockQuery.parse(request.query);
  const report = await getEventMissingStock({ eventId, clerkUserId: actor.clerkUserId, limit, ...(after ? { after } : {}) }, events, stock, items, users, invoices);
  response.status(200).json({ data: report });
});
