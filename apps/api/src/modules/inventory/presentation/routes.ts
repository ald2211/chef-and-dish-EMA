import { getAuth } from '@clerk/express';
import { Router, type Request } from 'express';
import { z } from 'zod';
import { env } from '../../../shared/config/env.js';
import { container } from '../../../container/register.js';
import { AppError } from '../../../shared/errors/app-error.js';
import { resolveIdentity } from '../../identity/application/resolve-identity.js';
import type { AuthorizedIdentityUser } from '../../identity/domain/user.js';
import { MongooseUserRepository } from '../../identity/infrastructure/mongoose-user-repository.js';
import { createItem } from '../application/create-item.js';
import { listItems } from '../application/list-items.js';
import { adjustStock } from '../application/adjust-stock.js';
import { restoreMissingStock } from '../application/restore-missing-stock.js';
import { recordLoadTrip } from '../application/record-load-trip.js';
import { recordUnloadTrip } from '../application/record-unload-trip.js';
import { correctStockTrip } from '../application/correct-stock-trip.js';
import { reconcileEventStock } from '../application/reconcile-event-stock.js';
import { changeEventReservation } from '../application/change-event-reservation.js';
import { nameStockTripActors } from '../application/name-stock-trip-actors.js';
import type { StockUnitOfWork } from '../application/stock-unit-of-work.js';
import { getStockWarehouseId } from '../infrastructure/location-model.js';
import { MongooseItemRepository } from '../infrastructure/mongoose-item-repository.js';
import { MongooseEventRepository } from '../../events/infrastructure/mongoose-event-repository.js';
import { getEvent } from '../../events/application/get-event.js';
import { MAX_TRACKED_UNITS_PER_ITEM_LOCATION } from '../domain/stock.js';
import type { WorkspacePush } from '../../notifications/application/workspace-push.js';

export const inventoryRouter = Router();

const users = new MongooseUserRepository();
const items = new MongooseItemRepository();
const events = new MongooseEventRepository();
const stockUnitOfWork = container.resolve<StockUnitOfWork>('stockUnitOfWork');
const push = container.resolve<WorkspacePush>('workspacePush');

function checkReconciliationPush(request: Request, eventId: string) {
  push.afterSave(request.id, () => push.notifyReconciliationReady(eventId, {
    ready: async (id) => {
      const [unloaded, outstanding, reconciliation] = await Promise.all([
        stockUnitOfWork.hasUnloadForEvent(id), stockUnitOfWork.listOutstandingForEvent(id), stockUnitOfWork.findReconciliationByEvent(id)
      ]);
      return unloaded && !reconciliation && outstanding.every((entry) => entry.remainingToReturnQuantity === 0);
    },
    claim: (id) => events.claimReconciliationPush(id)
  }));
}
const createItemSchema = z
  .object({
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
const legacyLocationIdSchema = z.string().regex(/^[0-9a-fA-F]{24}$/).toLowerCase().optional();
const stockAdjustmentSchema = z
  .object({
    itemId: z.string().regex(/^[0-9a-fA-F]{24}$/),
    locationId: legacyLocationIdSchema,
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
    locationId: legacyLocationIdSchema,
    itemId: z.string().regex(/^[0-9a-fA-F]{24}$/).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
    after: z
      .string()
      .regex(/^[0-9a-fA-F]{24}$/)
      .optional()
  })
  .strict();
const availableStockQuery = z.object({
  locationId: legacyLocationIdSchema,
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
    locationId: legacyLocationIdSchema,
    lines: z
      .array(
        z
          .object({
            itemId: z.string().regex(/^[0-9a-fA-F]{24}$/).toLowerCase(),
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
  locationId: legacyLocationIdSchema,
  returnLocationId: legacyLocationIdSchema,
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
    locationId: legacyLocationIdSchema,
    damagedQuantity: z.number().int().safe().nonnegative(),
    missingQuantity: z.number().int().safe().nonnegative()
  }).strict()).max(100).superRefine((lines, context) => {
    const items = new Set<string>();
    for (const [index, line] of lines.entries()) {
      if (items.has(line.itemId)) {
        context.addIssue({ code: 'custom', path: [index], message: 'Each item may appear only once.' });
      }
      items.add(line.itemId);
    }
  })
}).strict();
const eventIdSchema = z.string().regex(/^[0-9a-fA-F]{24}$/);
const restorationIdSchema = eventIdSchema.toLowerCase();
const restoreStockSchema = z.object({
  itemId: restorationIdSchema,
  eventId: restorationIdSchema,
  quantity: z.number().int().min(1).max(MAX_TRACKED_UNITS_PER_ITEM_LOCATION),
  reason: z.string().trim().min(1).max(240)
}).strict();
const restorationSourcesQuery = listItemsQuery.extend({ itemId: restorationIdSchema });

async function authenticatedUser(request: Request): Promise<AuthorizedIdentityUser> {
  if (!env.clerkConfigured)
    throw new AppError(503, 'AUTH_NOT_CONFIGURED', 'Authentication is not configured.');
  const { userId } = getAuth(request);
  if (!userId) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication is required.');
  return resolveIdentity(userId, env.initialAdminClerkUserIds, users);
}

function requireAdmin(user: AuthorizedIdentityUser): void {
  if (user.role !== 'ADMIN')
    throw new AppError(403, 'ADMIN_REQUIRED', 'Administrator access is required.');
}

async function resolveWarehouseId(...requestedIds: (string | undefined)[]): Promise<string> {
  const warehouseId = await getStockWarehouseId();
  if (requestedIds.some((id) => id !== undefined && id !== warehouseId)) {
    throw new AppError(404, 'LOCATION_NOT_FOUND', 'Stock location not found.');
  }
  return warehouseId;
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
  const totals = await stockUnitOfWork.getItemStockTotals(page.items.map((item) => item.id), await getStockWarehouseId());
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

inventoryRouter.get('/stock-restorations/sources', async (request, response) => {
  const actor = await authenticatedUser(request);
  requireAdmin(actor);
  const { itemId, limit, after } = restorationSourcesQuery.parse(request.query);
  const page = await stockUnitOfWork.listRecoverableMissing(itemId, await getStockWarehouseId(), limit, after);
  const sourceEvents = await events.listByIds(page.sources.map((source) => source.eventId));
  const sourceById = new Map(sourceEvents.map((event) => [event.id, event]));
  const data = page.sources.flatMap((source) => {
    const event = sourceById.get(source.eventId);
    return event ? [{ ...source, eventName: event.name, startsAt: event.startsAt }] : [];
  });
  response.status(200).json({ data, pagination: { nextCursor: page.nextCursor } });
});

inventoryRouter.post('/stock-restorations', async (request, response) => {
  const actor = await authenticatedUser(request);
  requireAdmin(actor);
  const input = restoreStockSchema.parse(request.body);
  const idempotencyKey = idempotencyKeySchema.parse(request.get('Idempotency-Key'));
  const event = await getEvent(input.eventId, actor.role, actor.clerkUserId, events);
  const result = await restoreMissingStock({
    ...input, idempotencyKey, eventName: event.name, locationId: await getStockWarehouseId(), actorClerkUserId: actor.clerkUserId
  }, stockUnitOfWork);
  response.status(result.replayed ? 200 : 201).json({ data: result.movement });
});

inventoryRouter.post('/stock-adjustments', async (request, response) => {
  const actor = await authenticatedUser(request);
  requireAdmin(actor);
  const input = stockAdjustmentSchema.parse(request.body);
  const idempotencyKey = idempotencyKeySchema.parse(request.get('Idempotency-Key'));
  const result = await adjustStock(
    { ...input, locationId: await resolveWarehouseId(input.locationId), idempotencyKey, actorClerkUserId: actor.clerkUserId },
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
      locationId: await resolveWarehouseId(input.locationId),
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
  const locationId = await resolveWarehouseId(input.locationId, input.returnLocationId);
  const result = await recordUnloadTrip(
    { ...input, locationId, returnLocationId: locationId, returnCreditTiming: 'EVENT_CLOSE', idempotencyKey, actorClerkUserId: actor.clerkUserId, actorRole: actor.role },
    stockUnitOfWork
  );
  response.status(result.replayed ? 200 : 201).json({ data: result.trip });
  if (!result.replayed) checkReconciliationPush(request, event.id);
});

const eventReservationSchema = z.object({
  itemId: z.string().regex(/^[0-9a-fA-F]{24}$/).toLowerCase(),
  locationId: legacyLocationIdSchema,
  quantity: z.number().int().safe().positive(),
  action: z.enum(['RESERVE', 'RELEASE']),
  reason: z.string().trim().min(1).max(240)
}).strict();

inventoryRouter.get('/events/:eventId/loaded-items', async (request, response) => {
  const actor = await authenticatedUser(request);
  requireAdmin(actor);
  const eventId = eventIdSchema.parse(request.params.eventId);
  const query = listItemsQuery.parse(request.query);
  await getEvent(eventId, actor.role, actor.clerkUserId, events);
  const page = await stockUnitOfWork.listLoadedItemsForEvent(eventId, query.limit, query.after);
  const catalog = await items.listByIds(page.items.map((row) => row.itemId));
  const names = new Map(catalog.map((item) => [item.id, item.name]));
  const data = page.items.map((row) => ({ ...row, name: names.get(row.itemId) ?? `Inventory item ${row.itemId}` }));
  response.status(200).json({ data, pagination: { nextCursor: page.nextCursor } });
});

inventoryRouter.get('/events/:eventId/reservations', async (request, response) => {
  const actor = await authenticatedUser(request);
  const eventId = eventIdSchema.parse(request.params.eventId);
  await getEvent(eventId, actor.role, actor.clerkUserId, events);
  const query = listItemsQuery.parse(request.query);
  const page = await stockUnitOfWork.listReservationsForEvent(eventId, query.limit, query.after);
  const catalog = await items.listByIds(page.reservations.map((row) => row.itemId));
  const itemById = new Map(catalog.map((item) => [item.id, item]));
  const data = page.reservations.map((row) => ({
    ...row,
    loadedQuantity: row.loadedQuantity ?? 0,
    item: itemById.get(row.itemId) ?? null
  }));
  response.status(200).json({ data, pagination: { nextCursor: page.nextCursor } });
});

inventoryRouter.post('/events/:eventId/reservations', async (request, response) => {
  const actor = await authenticatedUser(request);
  requireAdmin(actor);
  const eventId = eventIdSchema.parse(request.params.eventId);
  const input = eventReservationSchema.parse(request.body);
  const event = await getEvent(eventId, actor.role, actor.clerkUserId, events);
  if (event.status === 'CLOSED' && input.action === 'RESERVE') throw new AppError(409, 'EVENT_CLOSED', 'This event is closed and cannot reserve stock.');
  const idempotencyKey = idempotencyKeySchema.parse(request.get('Idempotency-Key'));
  const result = await changeEventReservation({ ...input, locationId: await resolveWarehouseId(input.locationId), eventId, idempotencyKey, actorClerkUserId: actor.clerkUserId }, stockUnitOfWork);
  response.status(result.replayed ? 200 : 201).json({ data: result.movement });
});

inventoryRouter.get('/events/:eventId/outstanding', async (request, response) => {
  const actor = await authenticatedUser(request);
  const eventId = eventIdSchema.parse(request.params.eventId);
  await getEvent(eventId, actor.role, actor.clerkUserId, events);
  const hasRecordedUnload = await stockUnitOfWork.hasUnloadForEvent(eventId);
  const outstanding = await stockUnitOfWork.listOutstandingForEvent(eventId);
  response.status(200).json({ data: outstanding, hasRecordedUnload });
});

inventoryRouter.get('/events/:eventId/available-stock', async (request, response) => {
  const actor = await authenticatedUser(request);
  requireAdmin(actor);
  const eventId = eventIdSchema.parse(request.params.eventId);
  await getEvent(eventId, actor.role, actor.clerkUserId, events);
  const { locationId, limit, after } = availableStockQuery.parse(request.query);
  const page = await stockUnitOfWork.listBalances(await resolveWarehouseId(locationId), limit, after);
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
    itemId: z.string().regex(/^[0-9a-fA-F]{24}$/).toLowerCase(),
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
  if (!result.replayed) checkReconciliationPush(request, event.id);
});

inventoryRouter.post('/events/:eventId/reconciliation', async (request, response) => {
  const actor = await authenticatedUser(request);
  requireAdmin(actor);
  const eventId = eventIdSchema.parse(request.params.eventId);
  await getEvent(eventId, actor.role, actor.clerkUserId, events);
  const input = reconciliationSchema.parse(request.body);
  const idempotencyKey = idempotencyKeySchema.parse(request.get('Idempotency-Key'));
  const locationId = await resolveWarehouseId(...input.lines.map((line) => line.locationId));
  const result = await reconcileEventStock({
    eventId,
    lines: input.lines.map((line) => ({ ...line, locationId })),
    idempotencyKey,
    actorClerkUserId: actor.clerkUserId
  }, stockUnitOfWork);
  response.status(result.replayed ? 200 : 201).json({ data: result.reconciliation });
});

inventoryRouter.get('/balances', async (request, response) => {
  const actor = await authenticatedUser(request);
  requireAdmin(actor);
  const query = balanceQuery.parse(request.query);
  const page = await stockUnitOfWork.listBalances(await resolveWarehouseId(query.locationId), query.limit, query.after, query.itemId);
  response.status(200).json({ data: page.balances, pagination: { nextCursor: page.nextCursor } });
});

inventoryRouter.get('/movements', async (request, response) => {
  const actor = await authenticatedUser(request);
  requireAdmin(actor);
  const query = movementQuery.parse(request.query);
  const page = await stockUnitOfWork.listMovements(
    await resolveWarehouseId(query.locationId),
    query.itemId,
    query.limit,
    query.after
  );
  response.status(200).json({ data: page.movements, pagination: { nextCursor: page.nextCursor } });
});
