import { getAuth } from '@clerk/express';
import { Router, type Request } from 'express';
import { z } from 'zod';
import { env } from '../../../shared/config/env.js';
import { AppError } from '../../../shared/errors/app-error.js';
import { resolveIdentity } from '../../identity/application/resolve-identity.js';
import type { AuthorizedIdentityUser } from '../../identity/domain/user.js';
import { MongooseUserRepository } from '../../identity/infrastructure/mongoose-user-repository.js';
import { createCustomer } from '../application/create-customer.js';
import { listCustomers } from '../application/list-customers.js';
import { MongooseCustomerRepository } from '../infrastructure/mongoose-customer-repository.js';

export const customersRouter = Router();
const users = new MongooseUserRepository();
const customers = new MongooseCustomerRepository();
const customerSchema = z.object({
  name: z.string().trim().min(1).max(160),
  billingEmail: z.string().trim().email().max(254).transform((value) => value.toLowerCase()).optional(),
  phone: z.string().trim().min(3).max(40).optional(),
  billingAddress: z.string().trim().min(1).max(500).optional()
}).strict();
const paginationSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  after: z.string().regex(/^[0-9a-fA-F]{24}$/).optional()
}).strict();

async function authenticatedUser(request: Request): Promise<AuthorizedIdentityUser> {
  if (!env.clerkConfigured) throw new AppError(503, 'AUTH_NOT_CONFIGURED', 'Authentication is not configured.');
  const { userId } = getAuth(request);
  if (!userId) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication is required.');
  return resolveIdentity(userId, env.initialAdminClerkUserIds, users);
}

function requireAdmin(user: AuthorizedIdentityUser): void {
  if (user.role !== 'ADMIN') throw new AppError(403, 'ADMIN_REQUIRED', 'Administrator access is required.');
}

customersRouter.get('/', async (request, response) => {
  const actor = await authenticatedUser(request);
  requireAdmin(actor);
  const query = paginationSchema.parse(request.query);
  const page = await listCustomers(query.limit, query.after, customers);
  response.status(200).json({ data: page.customers, pagination: { nextCursor: page.nextCursor } });
});

customersRouter.post('/', async (request, response) => {
  const actor = await authenticatedUser(request);
  requireAdmin(actor);
  const input = customerSchema.parse(request.body);
  const customer = await createCustomer({
    name: input.name,
    ...(input.billingEmail ? { billingEmail: input.billingEmail } : {}),
    ...(input.phone ? { phone: input.phone } : {}),
    ...(input.billingAddress ? { billingAddress: input.billingAddress } : {})
  }, customers);
  response.status(201).json({ data: customer });
});
