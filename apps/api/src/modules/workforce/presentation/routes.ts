import { getAuth } from '@clerk/express';
import { Router, type Request } from 'express';
import { z } from 'zod';
import { env } from '../../../shared/config/env.js';
import { AppError } from '../../../shared/errors/app-error.js';
import { resolveIdentity } from '../../identity/application/resolve-identity.js';
import type { IdentityUser } from '../../identity/domain/user.js';
import { MongooseUserRepository } from '../../identity/infrastructure/mongoose-user-repository.js';
import { MongooseEventRepository } from '../../events/infrastructure/mongoose-event-repository.js';
import { recordWorkerLedgerEntry } from '../application/record-worker-ledger-entry.js';
import type { WorkerLedgerCommand, WorkerLedgerRepository } from '../application/worker-ledger-repository.js';
import { MongooseWorkerLedgerRepository } from '../infrastructure/mongoose-worker-ledger-repository.js';
import { MongooseWorkerRepository } from '../infrastructure/mongoose-worker-repository.js';

export const workforceRouter = Router();
const users = new MongooseUserRepository();
const events = new MongooseEventRepository();
const workers = new MongooseWorkerRepository();
const ledger: WorkerLedgerRepository = new MongooseWorkerLedgerRepository();
const objectIdSchema = z.string().regex(/^[0-9a-fA-F]{24}$/).transform((id) => id.toLowerCase());
const idempotencyKeySchema = z.string().min(8).max(128).regex(/^[\x21-\x7E]+$/);
const createWorkerSchema = z.object({
  name: z.string().trim().min(1).max(160),
  roleLabel: z.string().trim().min(1).max(80).optional(),
  phone: z.string().trim().min(3).max(40).optional()
}).strict();
const paginationSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  after: objectIdSchema.optional()
}).strict();
const ledgerEntrySchema = z.object({
  kind: z.enum(['EARNING', 'ADDITION', 'ADVANCE', 'PAYMENT', 'DEDUCTION']),
  amountMinor: z.number().int().safe().positive(),
  reason: z.string().trim().min(1).max(240),
  eventId: objectIdSchema.optional()
}).strict().superRefine((entry, context) => {
  if (entry.kind === 'EARNING' && !entry.eventId) {
    context.addIssue({ code: 'custom', path: ['eventId'], message: 'Earnings must be linked to an event.' });
  }
});
const decisionSchema = z.object({ reason: z.string().trim().min(1).max(240) }).strict();

async function authenticatedUser(request: Request): Promise<IdentityUser> {
  if (!env.clerkConfigured) throw new AppError(503, 'AUTH_NOT_CONFIGURED', 'Authentication is not configured.');
  const { userId } = getAuth(request);
  if (!userId) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication is required.');
  return resolveIdentity(userId, env.initialAdminClerkUserIds, users);
}

function requireAdmin(user: IdentityUser): void {
  if (user.role !== 'ADMIN') throw new AppError(403, 'ADMIN_REQUIRED', 'Administrator access is required.');
}

workforceRouter.get('/', async (request, response) => {
  const actor = await authenticatedUser(request);
  requireAdmin(actor);
  const query = paginationSchema.parse(request.query);
  const page = await workers.list(query.limit, query.after);
  response.status(200).json({ data: page.workers, pagination: { nextCursor: page.nextCursor } });
});

workforceRouter.post('/', async (request, response) => {
  const actor = await authenticatedUser(request);
  requireAdmin(actor);
  const input = createWorkerSchema.parse(request.body);
  const worker = await workers.create({
    name: input.name,
    ...(input.roleLabel ? { roleLabel: input.roleLabel } : {}),
    ...(input.phone ? { phone: input.phone } : {})
  });
  response.status(201).json({ data: worker });
});

workforceRouter.get('/events/:eventId/ledger', async (request, response) => {
  const actor = await authenticatedUser(request);
  requireAdmin(actor);
  const eventId = objectIdSchema.parse(request.params.eventId);
  if (!(await events.findAccessibleById(eventId, 'ADMIN', actor.clerkUserId))) throw new AppError(404, 'EVENT_NOT_FOUND', 'Event not found.');
  const query = paginationSchema.parse(request.query);
  const page = await ledger.listForEvent(eventId, query.limit, query.after);
  response.status(200).json({ data: page.entries, pagination: { nextCursor: page.nextCursor } });
});

workforceRouter.get('/:workerId/ledger', async (request, response) => {
  const actor = await authenticatedUser(request);
  requireAdmin(actor);
  const workerId = objectIdSchema.parse(request.params.workerId);
  if (!(await workers.find(workerId))) throw new AppError(404, 'WORKER_NOT_FOUND', 'Worker not found.');
  const query = paginationSchema.parse(request.query);
  const page = await ledger.list(workerId, query.limit, query.after);
  response.status(200).json({ data: page.entries, pagination: { nextCursor: page.nextCursor } });
});

workforceRouter.post('/:workerId/ledger', async (request, response) => {
  const actor = await authenticatedUser(request);
  requireAdmin(actor);
  const workerId = objectIdSchema.parse(request.params.workerId);
  const input = ledgerEntrySchema.parse(request.body);
  const idempotencyKey = idempotencyKeySchema.parse(request.get('Idempotency-Key'));
  if (input.eventId && !(await events.findAccessibleById(input.eventId, 'ADMIN', actor.clerkUserId))) {
    throw new AppError(404, 'EVENT_NOT_FOUND', 'Event not found.');
  }
  const command: WorkerLedgerCommand = {
    kind: input.kind,
    workerId,
    amountMinor: input.amountMinor,
    idempotencyKey,
    reason: input.reason,
    actorClerkUserId: actor.clerkUserId,
    ...(input.eventId ? { eventId: input.eventId } : {})
  };
  const result = await recordWorkerLedgerEntry(command, ledger);
  response.status(result.replayed ? 200 : 201).json({ data: result.entry, worker: result.worker });
});

for (const decision of ['approve', 'reject'] as const) {
  workforceRouter.post('/:workerId/deductions/:entryId/' + decision, async (request, response) => {
    const actor = await authenticatedUser(request);
    requireAdmin(actor);
    const workerId = objectIdSchema.parse(request.params.workerId);
    const relatedEntryId = objectIdSchema.parse(request.params.entryId);
    const input = decisionSchema.parse(request.body);
    const idempotencyKey = idempotencyKeySchema.parse(request.get('Idempotency-Key'));
    const command: WorkerLedgerCommand = {
      kind: decision === 'approve' ? 'DEDUCTION_APPROVAL' : 'DEDUCTION_REJECTION',
      workerId,
      relatedEntryId,
      idempotencyKey,
      reason: input.reason,
      actorClerkUserId: actor.clerkUserId
    };
    const result = await recordWorkerLedgerEntry(command, ledger);
    response.status(result.replayed ? 200 : 201).json({ data: result.entry, worker: result.worker });
  });
}
