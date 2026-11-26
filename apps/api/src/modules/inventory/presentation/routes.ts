import { getAuth } from '@clerk/express';
import { Router, type Request } from 'express';
import { z } from 'zod';
import { env } from '../../../shared/config/env.js';
import { container } from '../../../container/register.js';
import { AppError } from '../../../shared/errors/app-error.js';
import { resolveIdentity } from '../../identity/application/resolve-identity.js';
import type { IdentityUser } from '../../identity/domain/user.js';
import { MongooseUserRepository } from '../../identity/infrastructure/mongoose-user-repository.js';
import { createItem } from '../application/create-item.js';
import { createLocation } from '../application/create-location.js';
import { updateLocation } from '../application/update-location.js';
import { listLocations } from '../application/list-locations.js';
import { listItems } from '../application/list-items.js';
import { adjustStock } from '../application/adjust-stock.js';
import { recordLoadTrip } from '../application/record-load-trip.js';
import { recordUnloadTrip } from '../application/record-unload-trip.js';
import { correctStockTrip } from '../application/correct-stock-trip.js';
import { reconcileEventStock } from '../application/reconcile-event-stock.js';
import { changeEventReservation } from '../application/change-event-reservation.js';
import { nameStockTripActors } from '../application/name-stock-trip-actors.js';
import type { StockUnitOfWork } from '../application/stock-unit-of-work.js';
import { MongooseLocationRepository } from '../infrastructure/mongoose-location-repository.js';
import { MongooseItemRepository } from '../infrastructure/mongoose-item-repository.js';
import { MongooseEventRepository } from '../../events/infrastructure/mongoose-event-repository.js';
import { getEvent } from '../../events/application/get-event.js';
import { MAX_TRACKED_UNITS_PER_ITEM_LOCATION } from '../domain/stock.js';

export const inventoryRouter = Router();

const users = new MongooseUserRepository();
const items = new MongooseItemRepository();
const locations = new MongooseLocationRepository();
const events = new MongooseEventRepository();
const stockUnitOfWork = container.resolve<StockUnitOfWork>('stockUnitOfWork');
const createItemSchema = z
  .object({
    sku: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9][A-Z0-9_-]{0,39}$/),
    name: z.string().trim().min(1).max(160),
    unit: z.string().trim().min(1).max(40)
  })
  .strict();
const listItemsQuery = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(50),
    after: z
      .string()
      .regex(/^[0-9a-fA-F]{24}$/)
      .optional()
  })
  .strict();
const createLocationSchema = z
  .object({
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9][A-Z0-9_-]{0,31}$/),
    name: z.string().trim().min(1).max(120)
  })
  .strict();
const stockAdjustmentSchema = z
  .object({
    itemId: z.string().regex(/^[0-9a-fA-F]{24}$/),
    locationId: z.string().regex(/^[0-9a-fA-F]{24}$/),
    quantityDelta: z
      .number()
      .int()
      .safe()
      .min(-MAX_TRACKED_UNITS_PER_ITEM_LOCATION)
      .max(MAX_TRACKED_UNITS_PER_ITEM_LOCATION)
      .refine((quantity) => quantity !== 0),
    reason: z.string().trim().min(1).max(240)
  })
  .strict();
const balanceQuery = z
  .object({
    locationId: z.string().regex(/^[0-9a-fA-F]{24}$/).optional(),
    itemId: z.string().regex(/^[0-9a-fA-F]{24}$/).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
    after: z
      .string()
      .regex(/^[0-9a-fA-F]{24}$/)
      .optional()
  })
  .strict()
  .refine((query) => Boolean(query.locationId || query.itemId), 'Choose a stock location or item.');
const availableStockQuery = z.object({
  locationId: z.string().regex(/^[0-9a-fA-F]{24}$/),
  limit: z.coerce.number().int().min(1).max(100).default(100),
  after: z.string().regex(/^[0-9a-fA-F]{24}$/).optional()
}).strict();
const movementQuery = balanceQuery;
const idempotencyKeySchema = z
  .string()
  .min(8)
  .max(128)
  .regex(/^[\x21-\x7E]+$/);
const eventTripSchema = z
  .object({
    eventId: z.string().regex(/^[0-9a-fA-F]{24}$/),
    locationId: z.string().regex(/^[0-9a-fA-F]{24}$/),
    lines: z
      .array(
        z
          .object({
            itemId: z.string().regex(/^[0-9a-fA-F]{24}$/),
            quantity: z.number().int().safe().positive()
          })
          .strict()
      )
      .min(1)
      .max(100)
      .superRefine((lines, context) => {
        const itemIds = new Set<string>();
        for (const [index, line] of lines.entries()) {
          if (itemIds.has(line.itemId)) {
            context.addIssue({
              code: 'custom',
              path: [index, 'itemId'],
              message: 'Each item may appear only once per trip.'
            });
          }
          itemIds.add(line.itemId);
        }
      })
  })
  .strict();
const unloadTripSchema = z.object({
  eventId: z.string().regex(/^[0-9a-fA-F]{24}$/),
  locationId: z.string().regex(/^[0-9a-fA-F]{24}$/).transform((id) => id.toLowerCase()),
  returnLocationId: z.string().regex(/^[0-9a-fA-F]{24}$/).transform((id) => id.toLowerCase()).optional(),
  lines: z.array(z.object({
    itemId: z.string().regex(/^[0-9a-fA-F]{24}$/),
    quantity: z.number().int().safe().nonnegative(),
    damagedQuantity: z.number().int().safe().nonnegative().default(0),
    missingQuantity: z.number().int().safe().nonnegative().default(0)
  }).strict().refine((line) => line.quantity + line.damagedQuantity + line.missingQuantity > 0, 'Enter a returned, damaged, or missing quantity.'))
    .min(1).max(100).superRefine((lines, context) => {
      const itemIds = new Set<string>();
      for (const [index, line] of lines.entries()) {
        if (itemIds.has(line.itemId)) context.addIssue({ code: 'custom', path: [index, 'itemId'], message: 'Each item may appear only once per trip.' });
        itemIds.add(line.itemId);
      }
    })
}).strict();
const reconciliationSchema = z.object({
  lines: z.array(z.object({
    itemId: z.string().regex(/^[0-9a-fA-F]{24}$/).transform((id) => id.toLowerCase()),
    locationId: z.string().regex(/^[0-9a-fA-F]{24}$/).transform((id) => id.toLowerCase()),
    damagedQuantity: z.number().int().safe().nonnegative(),
    missingQuantity: z.number().int().safe().nonnegative()
  }).strict()).max(100).superRefine((lines, context) => {
    const pairs = new Set<string>();
    for (const [index, line] of lines.entries()) {
      const key = `${line.itemId}:${line.locationId}`;
      if (pairs.has(key)) {
        context.addIssue({ code: 'custom', path: [index], message: 'Each item and location may appear only once.' });
      }
      pairs.add(key);
    }
  })
}).strict();
const eventIdSchema = z.string().regex(/^[0-9a-fA-F]{24}$/);

async function authenticatedUser(request: Request): Promise<IdentityUser> {
  if (!env.clerkConfigured)
    throw new AppError(503, 'AUTH_NOT_CONFIGURED', 'Authentication is not configured.');
  const { userId } = getAuth(request);
  if (!userId) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication is required.');
  return resolveIdentity(userId, env.initialAdminClerkUserIds, users);
}

function requireAdmin(user: IdentityUser): void {
  if (user.role !== 'ADMIN')
    throw new AppError(403, 'ADMIN_REQUIRED', 'Administrator access is required.');
}

inventoryRouter.get('/items', async (request, response) => {
  await authenticatedUser(request);
  const query = listItemsQuery.parse(request.query);
  const page = await listItems(query.limit, query.after, items);
  response.status(200).json({ data: page.items, pagination: { nextCursor: page.nextCursor } });
});

inventoryRouter.get('/items/stock-summary', async (request, response) => {
  const actor = await authenticatedUser(request);
  requireAdmin(actor);
  const query = listItemsQuery.parse(request.query);
  const page = await listItems(query.limit, query.after, items);
  const totals = await stockUnitOfWork.getItemStockTotals(page.items.map((item) => item.id));
  const totalsById = new Map(totals.map((total) => [total.itemId, total]));
  const data = page.items.map((item) => {
    const stock = totalsById.get(item.id) ?? { itemId: item.id, available: 0, reserved: 0, outOnEvent: 0, damaged: 0, missing: 0 };
    const current = stock.available + stock.reserved + stock.outOnEvent;
    const total = current + stock.damaged + stock.missing;
    if (!Number.isSafeInteger(total)) throw new AppError(422, 'STOCK_TOTAL_OUT_OF_RANGE', 'Item stock total exceeds the supported range.');
    return { ...item, ...stock, current, total };
  });
  response.status(200).json({ data, pagination: { nextCursor: page.nextCursor } });
});

inventoryRouter.post('/items', async (request, response) => {
  const actor = await authenticatedUser(request);
  requireAdmin(actor);
  const input = createItemSchema.parse(request.body);
  const item = await createItem(input, items);
  response.status(201).json({ data: item });
});

inventoryRouter.get('/locations', async (request, response) => {
  await authenticatedUser(request);
  const query = listItemsQuery.parse(request.query);
  const page = await listLocations(query.limit, query.after, locations);
  response.status(200).json({ data: page.locations, pagination: { nextCursor: page.nextCursor } });
});

inventoryRouter.post('/locations', async (request, response) => {
  const actor = await authenticatedUser(request);
  requireAdmin(actor);
  const input = createLocationSchema.parse(request.body);
  const location = await createLocation(input, locations);
  response.status(201).json({ data: location });
});

inventoryRouter.patch('/locations/:locationId', async (request, response) => {
  const actor = await authenticatedUser(request);
  requireAdmin(actor);
  const locationId = eventIdSchema.parse(request.params.locationId);
  const input = createLocationSchema.parse(request.body);
  const location = await updateLocation(locationId, input, locations);
  if (!location) throw new AppError(404, 'LOCATION_NOT_FOUND', 'Stock location not found.');
  response.status(200).json({ data: location });
});

inventoryRouter.post('/stock-adjustments', async (request, response) => {
  const actor = await authenticatedUser(request);
  requireAdmin(actor);
  const input = stockAdjustmentSchema.parse(request.body);
  const idempotencyKey = idempotencyKeySchema.parse(request.get('Idempotency-Key'));
  const result = await adjustStock(
    { ...input, idempotencyKey, actorClerkUserId: actor.clerkUserId },
    stockUnitOfWork
  );
  response.status(result.replayed ? 200 : 201).json({ data: result.movement });
});

inventoryRouter.post('/load-trips', async (request, response) => {
  const actor = await authenticatedUser(request);
  const input = eventTripSchema.parse(request.body);
  const event = await getEvent(input.eventId, actor.role, actor.clerkUserId, events);
  if (event.status !== 'ACTIVE') throw new AppError(409, 'EVENT_NOT_ACTIVE', 'Drivers can only record stock trips while the event is active.');
  const idempotencyKey = idempotencyKeySchema.parse(request.get('Idempotency-Key'));
  const result = await recordLoadTrip(
    {
      ...input,
      idempotencyKey,
      actorClerkUserId: actor.clerkUserId
    },
    stockUnitOfWork
  );
  response.status(result.replayed ? 200 : 201).json({ data: result.trip });
});

inventoryRouter.post('/unload-trips', async (request, response) => {
  const actor = await authenticatedUser(request);
  const input = unloadTripSchema.parse(request.body);
  const event = await getEvent(input.eventId, actor.role, actor.clerkUserId, events);
  if (event.status !== 'ACTIVE') throw new AppError(409, 'EVENT_NOT_ACTIVE', 'Drivers can only record stock trips while the event is active.');
  const idempotencyKey = idempotencyKeySchema.parse(request.get('Idempotency-Key'));
  const result = await recordUnloadTrip(
    { ...input, returnLocationId: input.returnLocationId ?? input.locationId, idempotencyKey, actorClerkUserId: actor.clerkUserId },
    stockUnitOfWork
  );
  response.status(result.replayed ? 200 : 201).json({ data: result.trip });
});

const eventReservationSchema = z.object({
  itemId: z.string().regex(/^[0-9a-fA-F]{24}$/),
  locationId: z.string().regex(/^[0-9a-fA-F]{24}$/),
  quantity: z.number().int().safe().positive(),
  action: z.enum(['RESERVE', 'RELEASE']),
  reason: z.string().trim().min(1).max(240)
}).strict();

inventoryRouter.get('/events/:eventId/reservations', async (request, response) => {
  const actor = await authenticatedUser(request);
  const eventId = eventIdSchema.parse(request.params.eventId);
  await getEvent(eventId, actor.role, actor.clerkUserId, events);
  const query = listItemsQuery.parse(request.query);
  const page = await stockUnitOfWork.listReservationsForEvent(eventId, query.limit, query.after);
  response.status(200).json({ data: page.reservations, pagination: { nextCursor: page.nextCursor } });
});

inventoryRouter.post('/events/:eventId/reservations', async (request, response) => {
  const actor = await authenticatedUser(request);
  requireAdmin(actor);
  const eventId = eventIdSchema.parse(request.params.eventId);
  const input = eventReservationSchema.parse(request.body);
  const event = await getEvent(eventId, actor.role, actor.clerkUserId, events);
  if (event.status === 'CLOSED' && input.action === 'RESERVE') throw new AppError(409, 'EVENT_CLOSED', 'This event is closed and cannot reserve stock.');
  const idempotencyKey = idempotencyKeySchema.parse(request.get('Idempotency-Key'));
  const result = await changeEventReservation({ ...input, eventId, idempotencyKey, actorClerkUserId: actor.clerkUserId }, stockUnitOfWork);
  response.status(result.replayed ? 200 : 201).json({ data: result.movement });
});

inventoryRouter.get('/events/:eventId/outstanding', async (request, response) => {
  const actor = await authenticatedUser(request);
  const eventId = eventIdSchema.parse(request.params.eventId);
  await getEvent(eventId, actor.role, actor.clerkUserId, events);
  const outstanding = await stockUnitOfWork.listOutstandingForEvent(eventId);
  response.status(200).json({ data: outstanding });
});

inventoryRouter.get('/events/:eventId/available-stock', async (request, response) => {
  const actor = await authenticatedUser(request);
  const eventId = eventIdSchema.parse(request.params.eventId);
  await getEvent(eventId, actor.role, actor.clerkUserId, events);
  const { locationId, limit, after } = availableStockQuery.parse(request.query);
  const page = await stockUnitOfWork.listBalances(locationId, limit, after);
  response.status(200).json({ data: page.balances, pagination: { nextCursor: page.nextCursor } });
});

inventoryRouter.get('/events/:eventId/trips', async (request, response) => {
  const actor = await authenticatedUser(request);
  const eventId = eventIdSchema.parse(request.params.eventId);
  await getEvent(eventId, actor.role, actor.clerkUserId, events);
  const query = z.object({ limit: z.coerce.number().int().min(1).max(100).default(50) }).strict().parse(request.query);
  const trips = await stockUnitOfWork.listLatestTripsForEvent(eventId, query.limit);
  response.status(200).json({ data: await nameStockTripActors(trips, users) });
});

inventoryRouter.post('/trips/:tripId/corrections', async (request, response) => {
  const actor = await authenticatedUser(request);
  const tripId = eventIdSchema.parse(request.params.tripId);
  const target = await stockUnitOfWork.findTripById(tripId);
  if (!target) throw new AppError(404, 'TRIP_NOT_FOUND', 'Stock trip not found.');
  const event = await getEvent(target.eventId, actor.role, actor.clerkUserId, events);
  if (event.status !== 'ACTIVE') throw new AppError(409, 'EVENT_NOT_ACTIVE', 'Trips can only be corrected while the event is active.');
  const lineSchema = z.object({
    itemId: z.string().regex(/^[0-9a-fA-F]{24}$/),
    quantity: z.number().int().safe().nonnegative(),
    damagedQuantity: z.number().int().safe().nonnegative().default(0),
    missingQuantity: z.number().int().safe().nonnegative().default(0)
  }).strict().refine((line) => target.operation === 'LOAD' ? line.quantity > 0 : line.quantity + line.damagedQuantity + line.missingQuantity > 0, 'Enter a valid quantity for each line.');
  const input = z.object({
    reason: z.string().trim().min(1).max(240),
    lines: z.array(lineSchema).min(1).max(100).superRefine((lines, context) => {
      const ids = new Set<string>();
      for (const [index, line] of lines.entries()) {
        if (ids.has(line.itemId)) context.addIssue({ code: 'custom', path: [index, 'itemId'], message: 'Each item may appear only once per trip.' });
        ids.add(line.itemId);
      }
    })
  }).strict().parse(request.body);
  const result = await correctStockTrip({
    tripId,
    ...input,
    idempotencyKey: idempotencyKeySchema.parse(request.get('Idempotency-Key')),
    actorClerkUserId: actor.clerkUserId,
    actorRole: actor.role
  }, stockUnitOfWork);
  response.status(result.replayed ? 200 : 201).json({ data: result.trip });
});

inventoryRouter.post('/events/:eventId/reconciliation', async (request, response) => {
  const actor = await authenticatedUser(request);
  requireAdmin(actor);
  const eventId = eventIdSchema.parse(request.params.eventId);
  await getEvent(eventId, actor.role, actor.clerkUserId, events);
  const input = reconciliationSchema.parse(request.body);
  const idempotencyKey = idempotencyKeySchema.parse(request.get('Idempotency-Key'));
  const result = await reconcileEventStock({
    eventId,
    ...input,
    idempotencyKey,
    actorClerkUserId: actor.clerkUserId
  }, stockUnitOfWork);
  response.status(result.replayed ? 200 : 201).json({ data: result.reconciliation });
});

inventoryRouter.get('/balances', async (request, response) => {
  const actor = await authenticatedUser(request);
  requireAdmin(actor);
  const query = balanceQuery.parse(request.query);
  const page = await stockUnitOfWork.listBalances(query.locationId, query.limit, query.after, query.itemId);
  response.status(200).json({ data: page.balances, pagination: { nextCursor: page.nextCursor } });
});

inventoryRouter.get('/movements', async (request, response) => {
  const actor = await authenticatedUser(request);
  requireAdmin(actor);
  const query = movementQuery.parse(request.query);
  const page = await stockUnitOfWork.listMovements(
    query.locationId,
    query.itemId,
    query.limit,
    query.after
  );
  response.status(200).json({ data: page.movements, pagination: { nextCursor: page.nextCursor } });
});
