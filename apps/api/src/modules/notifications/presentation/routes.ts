import { getAuth } from '@clerk/express';
import { Router, type Request } from 'express';
import { z } from 'zod';
import { container } from '../../../container/register.js';
import { env } from '../../../shared/config/env.js';
import { AppError } from '../../../shared/errors/app-error.js';
import { createUserRateLimit } from '../../../shared/http/user-rate-limit.js';
import { resolveIdentity } from '../../identity/application/resolve-identity.js';
import type { UserRepository } from '../../identity/application/user-repository.js';
import type { PushSubscriptionRepository } from '../application/workspace-push.js';
import { isBrowserPushEndpoint } from '../infrastructure/browser-push.js';

const endpoint = z.string().max(2048).refine(isBrowserPushEndpoint, 'Unsupported browser push endpoint.');
const subscriptionSchema = z.object({
  endpoint,
  keys: z.object({
    p256dh: z.string().regex(/^B[A-Za-z0-9_-]{86}$/),
    auth: z.string().regex(/^[A-Za-z0-9_-]{22}$/)
  }).strict()
}).strict();
const removalSchema = z.object({ endpoint }).strict();

export const notificationsRouter = Router();
const subscriptionWriteLimit = createUserRateLimit(20);
const users = container.resolve<UserRepository>('userRepository');
const subscriptions = container.resolve<PushSubscriptionRepository>('pushSubscriptions');

function authenticatedUserId(request: Request): string {
  if (!env.clerkConfigured) throw new AppError(503, 'AUTH_NOT_CONFIGURED', 'Authentication is not configured.');
  const { userId } = getAuth(request);
  if (!userId) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication is required.');
  return userId;
}

notificationsRouter.get('/push-config', async (request, response) => {
  await resolveIdentity(authenticatedUserId(request), env.initialAdminClerkUserIds, users);
  response.set('Cache-Control', 'private, no-store').json({ data: { publicKey: env.WEB_PUSH_PUBLIC_KEY || null } });
});

notificationsRouter.put('/push-subscription', subscriptionWriteLimit, async (request, response) => {
  const user = await resolveIdentity(authenticatedUserId(request), env.initialAdminClerkUserIds, users);
  if (!env.webPushConfigured) throw new AppError(503, 'PUSH_NOT_CONFIGURED', 'Workspace push notifications are unavailable.');
  const subscription = subscriptionSchema.parse(request.body);
  await subscriptions.save(user.clerkUserId, subscription);
  response.status(204).end();
});

notificationsRouter.delete('/push-subscription', subscriptionWriteLimit, async (request, response) => {
  const userId = authenticatedUserId(request);
  const input = removalSchema.parse(request.body);
  await subscriptions.remove(userId, input.endpoint);
  response.status(204).end();
});
