import { getAuth } from '@clerk/express';
import { Router, type Request } from 'express';
import { z } from 'zod';
import { env } from '../../../shared/config/env.js';
import { AppError } from '../../../shared/errors/app-error.js';
import { MongooseInvoiceRepository } from '../../billing/infrastructure/mongoose-invoice-repository.js';
import { resolveIdentity } from '../../identity/application/resolve-identity.js';
import type { AuthorizedIdentityUser } from '../../identity/domain/user.js';
import { MongooseUserRepository } from '../../identity/infrastructure/mongoose-user-repository.js';
import { createCustomer } from '../application/create-customer.js';
import { listCustomers } from '../application/list-customers.js';
import { updateCustomer } from '../application/update-customer.js';
import type { NewCustomer } from '../domain/customer.js';
import { MongooseCustomerRepository } from '../infrastructure/mongoose-customer-repository.js';
import { customerDetailsSchema } from './customer-details-schema.js';

export const customersRouter = Router();
const users = new MongooseUserRepository();
const customers = new MongooseCustomerRepository();
const invoices = new MongooseInvoiceRepository();
const paginationSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  after: z.string().regex(/^[0-9a-fA-F]{24}$/).optional(),
  search: z.string().trim().max(254).optional()
}).strict();
const customerIdSchema = z.string().regex(/^[0-9a-fA-F]{24}$/).toLowerCase();

function parseBillingDetails(body: unknown): NewCustomer {
  const input = customerDetailsSchema.parse(body);
  return {
    name: input.name,
    ...(input.billingEmail ? { billingEmail: input.billingEmail } : {}),
    phone: input.phone,
    ...(input.billingAddress ? { billingAddress: input.billingAddress } : {})
  };
}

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
  const page = await listCustomers(query.limit, query.after, customers, query.search);
  const issuedCustomers = new Set(await invoices.findIssuedCustomerIds(page.customers.map((customer) => customer.id)));
  response.status(200).json({
    data: page.customers.map((customer) => ({ ...customer, billingLocked: issuedCustomers.has(customer.id) })),
    pagination: { nextCursor: page.nextCursor }
  });
});

customersRouter.post('/', async (request, response) => {
  const actor = await authenticatedUser(request);
  requireAdmin(actor);
  const customer = await createCustomer(parseBillingDetails(request.body), customers);
  response.status(201).json({ data: { ...customer, billingLocked: false } });
});

customersRouter.put('/:customerId', async (request, response) => {
  const actor = await authenticatedUser(request);
  requireAdmin(actor);
  const id = customerIdSchema.parse(request.params.customerId);
  const customer = await updateCustomer(id, parseBillingDetails(request.body), actor.clerkUserId, customers, invoices);
  response.status(200).json({ data: { ...customer, billingLocked: false } });
});
