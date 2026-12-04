import { getAuth } from '@clerk/express';
import { Router, type Request } from 'express';
import { z } from 'zod';
import { MongooseCustomerRepository } from '../../customers/infrastructure/mongoose-customer-repository.js';
import { MongooseEventRepository } from '../../events/infrastructure/mongoose-event-repository.js';
import { container } from '../../../container/register.js';
import { env } from '../../../shared/config/env.js';
import { AppError } from '../../../shared/errors/app-error.js';
import { resolveIdentity } from '../../identity/application/resolve-identity.js';
import type { AuthorizedIdentityUser } from '../../identity/domain/user.js';
import { MongooseUserRepository } from '../../identity/infrastructure/mongoose-user-repository.js';
import type { StockUnitOfWork } from '../../inventory/application/stock-unit-of-work.js';
import { createInvoiceDraft } from '../application/create-invoice-draft.js';
import { issueInvoice } from '../application/issue-invoice.js';
import { recordInvoicePayment } from '../application/record-invoice-payment.js';
import { updateInvoiceDraft } from '../application/update-invoice-draft.js';
import { issueInvoiceCreditNote } from '../application/issue-invoice-credit-note.js';
import { MongooseInvoiceRepository } from '../infrastructure/mongoose-invoice-repository.js';
import type { InvoiceLineRequest } from '../domain/invoice.js';

export const billingRouter = Router();
const users = new MongooseUserRepository();
const customers = new MongooseCustomerRepository();
const events = new MongooseEventRepository();
const invoices = new MongooseInvoiceRepository();
const stock = container.resolve<StockUnitOfWork>('stockUnitOfWork');
const objectIdSchema = z.string().regex(/^[0-9a-fA-F]{24}$/).transform((id) => id.toLowerCase());
const rateBps = z.number().int().safe().min(0).max(10000);
const discountFields = {
  invoiceDiscountMinor: z.number().int().safe().nonnegative().optional(),
  invoiceDiscountRateBps: rateBps.optional()
};
function hasOneDiscount(input: z.output<z.ZodObject<typeof discountFields>>): boolean {
  return input.invoiceDiscountMinor === undefined || input.invoiceDiscountRateBps === undefined;
}
const discountTypeError = { message: 'Choose either a discount amount or a discount percentage.', path: ['invoiceDiscountRateBps'] };
const priceSchema = z.number().int().safe().nonnegative();
const invoiceLineFields = {
  description: z.string().trim().min(1).max(240),
  quantity: z.number().int().safe().positive(),
  discountRateBps: rateBps.default(0),
  shortageSource: z.object({ itemId: objectIdSchema, locationId: objectIdSchema }).strict().optional()
};
const invoiceLineSchema = z.union([
  z.object({ ...invoiceLineFields, linePriceMinor: priceSchema }).strict(),
  z.object({ ...invoiceLineFields, unitRateMinor: priceSchema }).strict()
]);
function toInvoiceLineRequest(line: z.output<typeof invoiceLineSchema>): InvoiceLineRequest {
  const { shortageSource, ...fields } = line;
  return { ...fields, ...(shortageSource ? { shortageSource } : {}) };
}
const invoiceRequestSchema = z.object({
  customerId: objectIdSchema,
  eventId: objectIdSchema.optional(),
  taxRateBps: rateBps,
  ...discountFields,
  lines: z.array(invoiceLineSchema).min(1).max(100).superRefine((lines, context) => {
    const sources = new Set<string>();
    for (const [index, line] of lines.entries()) {
      if (!line.shortageSource) continue;
      const key = `${line.shortageSource.itemId.toLowerCase()}:${line.shortageSource.locationId.toLowerCase()}`;
      if (sources.has(key)) {
        context.addIssue({ code: 'custom', path: [index, 'shortageSource'], message: 'Each confirmed shortage may appear only once per invoice.' });
      }
      sources.add(key);
    }
  })
}).strict().refine(hasOneDiscount, discountTypeError);
const invoiceIdempotencyKeySchema = z.string().min(8).max(128).regex(/^[\x21-\x7E]+$/);
const invoiceDraftUpdateSchema = z.object({
  eventId: z.union([objectIdSchema, z.null()]),
  taxRateBps: rateBps,
  ...discountFields,
  lines: invoiceRequestSchema.shape.lines
}).strict().refine(hasOneDiscount, discountTypeError);
const paymentSchema = z.object({
  amountMinor: z.number().int().safe().positive(),
  paymentMethod: z.string().trim().toUpperCase().regex(/^[A-Z][A-Z0-9_-]{1,31}$/),
  reference: z.string().trim().min(1).max(120).optional()
}).strict();
const creditNoteSchema = z.object({
  amountMinor: z.number().int().safe().positive(),
  reason: z.string().trim().min(1).max(240)
}).strict();
const paymentListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  after: objectIdSchema.optional(),
  customerId: objectIdSchema.optional(),
  eventId: objectIdSchema.optional(),
  balance: z.enum(['PENDING', 'SETTLED', 'DRAFT']).optional()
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

billingRouter.get('/', async (request, response) => {
  const actor = await authenticatedUser(request);
  requireAdmin(actor);
  const query = paymentListQuerySchema.parse(request.query);
  const page = await invoices.listAll(query.limit, query.after, {
    ...(query.customerId ? { customerId: query.customerId } : {}),
    ...(query.eventId ? { eventId: query.eventId } : {}),
    ...(query.balance ? { balance: query.balance } : {})
  });
  const eventIds = [...new Set(page.invoices.flatMap((invoice) => invoice.eventId ? [invoice.eventId] : []))];
  const eventNames = new Map((await events.listByIds(eventIds)).map(({ id, name }) => [id, name]));
  const data = page.invoices.map((invoice) => {
    const eventName = invoice.eventId ? eventNames.get(invoice.eventId) : undefined;
    return eventName ? { ...invoice, eventName } : invoice;
  });
  response.status(200).json({ data, pagination: { nextCursor: page.nextCursor } });
});

billingRouter.post('/', async (request, response) => {
  const actor = await authenticatedUser(request);
  requireAdmin(actor);
  const input = invoiceRequestSchema.parse(request.body);
  const invoice = await createInvoiceDraft({
    customerId: input.customerId,
    ...(input.eventId ? { eventId: input.eventId } : {}),
    taxRateBps: input.taxRateBps,
    ...(input.invoiceDiscountMinor !== undefined ? { invoiceDiscountMinor: input.invoiceDiscountMinor } : {}),
    ...(input.invoiceDiscountRateBps !== undefined ? { invoiceDiscountRateBps: input.invoiceDiscountRateBps } : {}),
    lines: input.lines.map(toInvoiceLineRequest),
    actorClerkUserId: actor.clerkUserId
  }, invoices, customers, events, stock);
  response.status(201).json({ data: invoice });
});

billingRouter.get('/:invoiceId', async (request, response) => {
  const actor = await authenticatedUser(request);
  requireAdmin(actor);
  const invoiceId = objectIdSchema.parse(request.params.invoiceId);
  const invoice = await invoices.findById(invoiceId);
  if (!invoice) throw new AppError(404, 'INVOICE_NOT_FOUND', 'Invoice not found.');
  const event = invoice.eventId ? await events.findById(invoice.eventId) : null;
  response.status(200).json({ data: event ? { ...invoice, eventName: event.name } : invoice });
});

billingRouter.patch('/:invoiceId', async (request, response) => {
  const actor = await authenticatedUser(request);
  requireAdmin(actor);
  const invoiceId = objectIdSchema.parse(request.params.invoiceId);
  const input = invoiceDraftUpdateSchema.parse(request.body);
  const invoice = await updateInvoiceDraft(invoiceId, {
    eventId: input.eventId,
    taxRateBps: input.taxRateBps,
    ...(input.invoiceDiscountMinor !== undefined ? { invoiceDiscountMinor: input.invoiceDiscountMinor } : {}),
    ...(input.invoiceDiscountRateBps !== undefined ? { invoiceDiscountRateBps: input.invoiceDiscountRateBps } : {}),
    lines: input.lines.map(toInvoiceLineRequest),
    actorClerkUserId: actor.clerkUserId
  }, invoices, customers, events, stock);
  response.status(200).json({ data: invoice });
});

billingRouter.post('/:invoiceId/issue', async (request, response) => {
  const actor = await authenticatedUser(request);
  requireAdmin(actor);
  const invoiceId = objectIdSchema.parse(request.params.invoiceId);
  if (request.body !== undefined) z.object({}).strict().parse(request.body);
  const idempotencyKey = invoiceIdempotencyKeySchema.parse(request.get('Idempotency-Key'));
  const result = await issueInvoice(invoiceId, idempotencyKey, actor.clerkUserId, invoices);
  response.status(result.replayed ? 200 : 201).json({ data: result.invoice });
});

billingRouter.post('/:invoiceId/payments', async (request, response) => {
  const actor = await authenticatedUser(request);
  requireAdmin(actor);
  const invoiceId = objectIdSchema.parse(request.params.invoiceId);
  const input = paymentSchema.parse(request.body);
  const idempotencyKey = invoiceIdempotencyKeySchema.parse(request.get('Idempotency-Key'));
  const result = await recordInvoicePayment({
    invoiceId,
    idempotencyKey,
    amountMinor: input.amountMinor,
    paymentMethod: input.paymentMethod,
    ...(input.reference ? { reference: input.reference } : {}),
    recordedByClerkUserId: actor.clerkUserId
  }, invoices);
  response.status(result.replayed ? 200 : 201).json({ data: result.payment, invoice: result.invoice });
});

billingRouter.get('/:invoiceId/payments', async (request, response) => {
  const actor = await authenticatedUser(request);
  requireAdmin(actor);
  const invoiceId = objectIdSchema.parse(request.params.invoiceId);
  if (!(await invoices.findById(invoiceId))) throw new AppError(404, 'INVOICE_NOT_FOUND', 'Invoice not found.');
  const query = paymentListQuerySchema.parse(request.query);
  const page = await invoices.listPayments(invoiceId, query.limit, query.after);
  response.status(200).json({ data: page.payments, pagination: { nextCursor: page.nextCursor } });
});

billingRouter.get('/:invoiceId/credit-notes', async (request, response) => {
  const actor = await authenticatedUser(request);
  requireAdmin(actor);
  const invoiceId = objectIdSchema.parse(request.params.invoiceId);
  if (!(await invoices.findById(invoiceId))) throw new AppError(404, 'INVOICE_NOT_FOUND', 'Invoice not found.');
  const query = paymentListQuerySchema.parse(request.query);
  const page = await invoices.listCreditNotes(invoiceId, query.limit, query.after);
  response.status(200).json({ data: page.creditNotes, pagination: { nextCursor: page.nextCursor } });
});

billingRouter.post('/:invoiceId/credit-notes', async (request, response) => {
  const actor = await authenticatedUser(request);
  requireAdmin(actor);
  const invoiceId = objectIdSchema.parse(request.params.invoiceId);
  const input = creditNoteSchema.parse(request.body);
  const idempotencyKey = invoiceIdempotencyKeySchema.parse(request.get('Idempotency-Key'));
  const result = await issueInvoiceCreditNote({
    invoiceId,
    idempotencyKey,
    amountMinor: input.amountMinor,
    reason: input.reason,
    recordedByClerkUserId: actor.clerkUserId
  }, invoices);
  response.status(result.replayed ? 200 : 201).json({ data: result.creditNote, invoice: result.invoice });
});
