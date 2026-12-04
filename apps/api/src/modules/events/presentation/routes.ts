import { getAuth } from '@clerk/express';
import { Router, type Request } from 'express';
import { z } from 'zod';
import { env } from '../../../shared/config/env.js';
import { AppError } from '../../../shared/errors/app-error.js';
import { logger } from '../../../shared/logging/logger.js';
import { indiaEndOfDayExclusive, indiaStartOfDay } from '../../../shared/dates/india-calendar.js';
import { container } from '../../../container/register.js';
import type { WorkspacePush } from '../../notifications/application/workspace-push.js';
import { resolveIdentity } from '../../identity/application/resolve-identity.js';
import type { AuthorizedIdentityUser } from '../../identity/domain/user.js';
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
import { hasPayrollHistoryForEvent } from '../../workforce/infrastructure/legacy-payroll-history.js';
import { eventStatuses } from '../domain/event.js';

export const eventsRouter = Router();

const users = new MongooseUserRepository();
const events = new MongooseEventRepository();
const stock = new MongooseStockUnitOfWork();
const invoices = new MongooseInvoiceRepository();
const push = container.resolve<WorkspacePush>('workspacePush');
const eventIdSchema = z.string().regex(/^[0-9a-fA-F]{24}$/);
const accessibleEventsQuery = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(50),
  after: eventIdSchema.optional()
}).strict();
const eventFieldsSchema = z.object({
  name: z.string().trim().min(1).max(160),
  startsAt: z.string().trim().datetime({ offset: true }).transform((value) => new Date(value)),
  location: z.string().trim().min(1).max(240)
}).strict();
const createEventSchema = eventFieldsSchema.extend({ status: z.enum(eventStatuses).default('UPCOMING') });
const updateEventSchema = eventFieldsSchema.extend({ status: z.enum(eventStatuses) });
const listAdminEventsSchema = z.object({
  search: z.string().trim().max(100).optional(),
  searchBy: z.literal('name').optional(),
  status: z.enum(eventStatuses).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  after: z.string().regex(/^[0-9a-fA-F]{24}$/).optional(),
  page: z.coerce.number().int().min(1).optional()
}).strict()
  .refine(({ after, page }) => after === undefined || page === undefined, 'Choose either page or after.')
  .refine(({ from, to }) => !from || !to || from <= to, { path: ['to'], message: 'The end date must be on or after the start date.' });
const clerkUserIdSchema = z.string().regex(/^user_[A-Za-z0-9]+$/);
const assignDriverSchema = z.object({ clerkUserId: clerkUserIdSchema }).strict();
const unassignDriverParamsSchema = z.object({ eventId: eventIdSchema, clerkUserId: clerkUserIdSchema }).strict();

async function authenticatedUser(request: Request): Promise<AuthorizedIdentityUser> {
  if (!env.clerkConfigured) throw new AppError(503, 'AUTH_NOT_CONFIGURED', 'Authentication is not configured.');
  const { userId } = getAuth(request);
  if (!userId) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication is required.');
  return resolveIdentity(userId, env.initialAdminClerkUserIds, users);
}

function requireAdmin(user: AuthorizedIdentityUser): void {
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
  const { limit, after } = accessibleEventsQuery.parse(request.query);
  const page = await listEvents(actor.role, actor.clerkUserId, { limit, ...(after ? { after } : {}) }, events);
  response.status(200).json({ data: page.events, pagination: { nextCursor: page.nextCursor } });
});

eventsRouter.get('/manage', async (request, response) => {
  const actor = await authenticatedUser(request);
  requireAdmin(actor);
  const query = listAdminEventsSchema.parse(request.query);
  const page = await events.listForAdmin({
    limit: query.limit,
    ...(query.search ? { search: query.search } : {}),
    ...(query.searchBy ? { searchNameOnly: true } : {}),
    ...(query.status ? { status: query.status } : {}),
    ...(query.from ? { startsOnOrAfter: indiaStartOfDay(query.from) } : {}),
    ...(query.to ? { startsBefore: indiaEndOfDayExclusive(query.to) } : {}),
    ...(query.after ? { after: query.after } : {}),
    ...(query.page === undefined ? {} : { page: query.page })
  });
  response.status(200).json({ data: page.events, pagination: {
    nextCursor: page.nextCursor,
    ...(page.page === undefined ? {} : { page: page.page, totalPages: page.totalPages })
  } });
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
  }, (saved) => push.afterSave(request.id, () => push.notifyDrivers('event-schedule-changed', saved.id, saved.assignedDriverClerkUserIds)));
  response.status(200).json({ data: event });
});

eventsRouter.delete('/:eventId', async (request, response) => {
  const actor = await authenticatedUser(request);
  requireAdmin(actor);
  const eventId = eventIdSchema.parse(request.params.eventId);
  await deleteEvent(eventId, actor.clerkUserId, events, stock, invoices, hasPayrollHistoryForEvent);
  response.status(204).end();
});

eventsRouter.post('/:eventId/drivers', async (request, response) => {
  const actor = await authenticatedUser(request);
  requireAdmin(actor);
  const eventId = eventIdSchema.parse(request.params.eventId);
  const input = assignDriverSchema.parse(request.body);
  const changed = await assignDriver(eventId, input.clerkUserId, users, events);
  response.status(204).end();
  if (changed) push.afterSave(request.id, () => push.notifyDrivers('driver-assigned', eventId, [input.clerkUserId]));
});

eventsRouter.delete('/:eventId/drivers/:clerkUserId', async (request, response) => {
  const actor = await authenticatedUser(request);
  requireAdmin(actor);
  const { eventId, clerkUserId } = unassignDriverParamsSchema.parse(request.params);
  const { previous, event } = await unassignDriver(eventId, clerkUserId, events);
  logger.info({ requestId: request.id, eventId, actorClerkUserId: actor.clerkUserId, driverClerkUserId: clerkUserId }, 'Driver removal completed');
  response.status(200).json({ data: event });
  if (previous.assignedDriverClerkUserIds.includes(clerkUserId)) {
    push.afterSave(request.id, () => push.notifyDrivers('driver-removed', eventId, [clerkUserId]));
  }
});
