import { getAuth } from '@clerk/express';
import { Router, type Request } from 'express';
import { z } from 'zod';
import { env } from '../../../shared/config/env.js';
import { AppError } from '../../../shared/errors/app-error.js';
import { logger } from '../../../shared/logging/logger.js';
import { resolveIdentity } from '../../identity/application/resolve-identity.js';
import type { IdentityUser } from '../../identity/domain/user.js';
import { MongooseUserRepository } from '../../identity/infrastructure/mongoose-user-repository.js';
import { assignDriver } from '../application/assign-driver.js';
import { createEvent } from '../application/create-event.js';
import { deleteEvent } from '../application/delete-event.js';
import { getEvent, listEvents } from '../application/get-event.js';
import { unassignDriver } from '../application/unassign-driver.js';
import { updateEvent } from '../application/update-event.js';
import { MongooseEventRepository } from '../infrastructure/mongoose-event-repository.js';
import { MongooseStockUnitOfWork } from '../../inventory/infrastructure/mongoose-stock-unit-of-work.js';
import { releaseEventReturns } from '../../inventory/application/release-event-returns.js';
import { MongooseInvoiceRepository } from '../../billing/infrastructure/mongoose-invoice-repository.js';
import { MongooseWorkerLedgerRepository } from '../../workforce/infrastructure/mongoose-worker-ledger-repository.js';
import { eventStatuses } from '../domain/event.js';

export const eventsRouter = Router();

const users = new MongooseUserRepository();
const events = new MongooseEventRepository();
const stock = new MongooseStockUnitOfWork();
const invoices = new MongooseInvoiceRepository();
const workforce = new MongooseWorkerLedgerRepository();
const eventIdSchema = z.string().regex(/^[0-9a-fA-F]{24}$/);
const createEventSchema = z.object({
  name: z.string().trim().min(1).max(160),
  startsAt: z.string().datetime({ offset: true }).transform((value) => new Date(value)),
  location: z.string().trim().min(1).max(240),
  status: z.enum(eventStatuses).default('UPCOMING')
}).strict();
const updateEventSchema = z.object({
  name: z.string().trim().min(1).max(160),
  startsAt: z.string().datetime({ offset: true }).transform((value) => new Date(value)),
  location: z.string().trim().min(1).max(240),
  status: z.enum(eventStatuses)
}).strict();
const listAdminEventsSchema = z.object({
  search: z.string().trim().max(100).optional(),
  status: z.enum(eventStatuses).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  after: z.string().regex(/^[0-9a-fA-F]{24}$/).optional()
}).strict();
const clerkUserIdSchema = z.string().regex(/^user_[A-Za-z0-9]+$/);
const assignDriverSchema = z.object({ clerkUserId: clerkUserIdSchema }).strict();
const unassignDriverParamsSchema = z.object({ eventId: eventIdSchema, clerkUserId: clerkUserIdSchema }).strict();

async function authenticatedUser(request: Request): Promise<IdentityUser> {
  if (!env.clerkConfigured) throw new AppError(503, 'AUTH_NOT_CONFIGURED', 'Authentication is not configured.');
  const { userId } = getAuth(request);
  if (!userId) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication is required.');
  return resolveIdentity(userId, env.initialAdminClerkUserIds, users);
}

function requireAdmin(user: IdentityUser): void {
  if (user.role !== 'ADMIN') throw new AppError(403, 'ADMIN_REQUIRED', 'Administrator access is required.');
}

eventsRouter.post('/', async (request, response) => {
  const actor = await authenticatedUser(request);
  requireAdmin(actor);
  const input = createEventSchema.parse(request.body);
  const event = await createEvent(input, events);
  response.status(201).json({ data: event });
});

eventsRouter.get('/', async (request, response) => {
  const actor = await authenticatedUser(request);
  const result = await listEvents(actor.role, actor.clerkUserId, events);
  response.status(200).json({ data: result });
});

eventsRouter.get('/manage', async (request, response) => {
  const actor = await authenticatedUser(request);
  requireAdmin(actor);
  const query = listAdminEventsSchema.parse(request.query);
  const page = await events.listForAdmin({
    limit: query.limit,
    ...(query.search ? { search: query.search } : {}),
    ...(query.status ? { status: query.status } : {}),
    ...(query.after ? { after: query.after } : {})
  });
  response.status(200).json({ data: page.events, pagination: { nextCursor: page.nextCursor } });
});

eventsRouter.get('/:eventId', async (request, response) => {
  const actor = await authenticatedUser(request);
  const eventId = eventIdSchema.parse(request.params.eventId);
  const event = await getEvent(eventId, actor.role, actor.clerkUserId, events);
  response.status(200).json({ data: event });
});

eventsRouter.patch('/:eventId', async (request, response) => {
  const actor = await authenticatedUser(request);
  requireAdmin(actor);
  const eventId = eventIdSchema.parse(request.params.eventId);
  const input = updateEventSchema.parse(request.body);
  const event = await updateEvent(eventId, input, events, {
    hasFinalizedReconciliation: async (requestedEventId) => Boolean(await stock.findReconciliationByEvent(requestedEventId)),
    closeEvent: (requestedEventId, next) => events.closeWithStockRelease(requestedEventId, next,
      (session) => stock.execute((transaction) => releaseEventReturns(requestedEventId, actor.clerkUserId, transaction), session))
  });
  response.status(200).json({ data: event });
});

eventsRouter.delete('/:eventId', async (request, response) => {
  const actor = await authenticatedUser(request);
  requireAdmin(actor);
  const eventId = eventIdSchema.parse(request.params.eventId);
  await deleteEvent(eventId, actor.clerkUserId, events, stock, invoices, workforce);
  response.status(204).end();
});

eventsRouter.post('/:eventId/drivers', async (request, response) => {
  const actor = await authenticatedUser(request);
  requireAdmin(actor);
  const eventId = eventIdSchema.parse(request.params.eventId);
  const input = assignDriverSchema.parse(request.body);
  await assignDriver(eventId, input.clerkUserId, users, events);
  response.status(204).end();
});

eventsRouter.delete('/:eventId/drivers/:clerkUserId', async (request, response) => {
  const actor = await authenticatedUser(request);
  requireAdmin(actor);
  const { eventId, clerkUserId } = unassignDriverParamsSchema.parse(request.params);
  const event = await unassignDriver(eventId, clerkUserId, events);
  logger.info({ requestId: request.id, eventId, actorClerkUserId: actor.clerkUserId, driverClerkUserId: clerkUserId }, 'Driver removal completed');
  response.status(200).json({ data: event });
});
