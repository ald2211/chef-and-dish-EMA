import { getAuth } from '@clerk/express';
import { Router, type Request } from 'express';
import { z } from 'zod';
import { env } from '../../../shared/config/env.js';
import { AppError } from '../../../shared/errors/app-error.js';
import { resolveIdentity } from '../../identity/application/resolve-identity.js';
import type { IdentityUser } from '../../identity/domain/user.js';
import { MongooseUserRepository } from '../../identity/infrastructure/mongoose-user-repository.js';
import { createItem } from '../application/create-item.js';
import { listItems } from '../application/list-items.js';
import { MongooseItemRepository } from '../infrastructure/mongoose-item-repository.js';

export const inventoryRouter = Router();

const users = new MongooseUserRepository();
const items = new MongooseItemRepository();
const createItemSchema = z.object({
  sku: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9_-]{0,39}$/),
  name: z.string().trim().min(1).max(160),
  unit: z.string().trim().min(1).max(40)
}).strict();
const listItemsQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  after: z.string().regex(/^[0-9a-fA-F]{24}$/).optional()
}).strict();

async function authenticatedUser(request: Request): Promise<IdentityUser> {
  if (!env.clerkConfigured) throw new AppError(503, 'AUTH_NOT_CONFIGURED', 'Authentication is not configured.');
  const { userId } = getAuth(request);
  if (!userId) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication is required.');
  return resolveIdentity(userId, env.initialAdminClerkUserIds, users);
}

function requireAdmin(user: IdentityUser): void {
  if (user.role !== 'ADMIN') throw new AppError(403, 'ADMIN_REQUIRED', 'Administrator access is required.');
}

inventoryRouter.get('/items', async (request, response) => {
  await authenticatedUser(request);
  const query = listItemsQuery.parse(request.query);
  const page = await listItems(query.limit, query.after, items);
  response.status(200).json({ data: page.items, pagination: { nextCursor: page.nextCursor } });
});

inventoryRouter.post('/items', async (request, response) => {
  const actor = await authenticatedUser(request);
  requireAdmin(actor);
  const input = createItemSchema.parse(request.body);
  const item = await createItem(input, items);
  response.status(201).json({ data: item });
});
