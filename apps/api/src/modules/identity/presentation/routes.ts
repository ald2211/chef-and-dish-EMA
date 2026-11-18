import { clerkClient, getAuth } from '@clerk/express';
import { Router } from 'express';
import { z } from 'zod';
import { env } from '../../../shared/config/env.js';
import { AppError } from '../../../shared/errors/app-error.js';
import { provisionDriver } from '../application/provision-driver.js';
import { resolveIdentity } from '../application/resolve-identity.js';
import { MongooseUserRepository } from '../infrastructure/mongoose-user-repository.js';

export const identityRouter = Router();

const users = new MongooseUserRepository();
const provisionDriverRequest = z.object({ clerkUserId: z.string().regex(/^user_[A-Za-z0-9]+$/) }).strict();
const driverSearchQuery = z.object({ query: z.string().trim().min(2).max(100) }).strict();

identityRouter.get('/me', async (request, response, next) => {
  if (!env.clerkConfigured) {
    next(new AppError(503, 'AUTH_NOT_CONFIGURED', 'Authentication is not configured.'));
    return;
  }

  const { userId } = getAuth(request);
  if (!userId) {
    next(new AppError(401, 'UNAUTHENTICATED', 'Authentication is required.'));
    return;
  }

  const user = await resolveIdentity(userId, env.initialAdminClerkUserIds, users);
  response.status(200).json({ data: { clerkUserId: user.clerkUserId, role: user.role } });
});

identityRouter.post('/drivers', async (request, response, next) => {
  if (!env.clerkConfigured) {
    next(new AppError(503, 'AUTH_NOT_CONFIGURED', 'Authentication is not configured.'));
    return;
  }

  const { userId } = getAuth(request);
  if (!userId) {
    next(new AppError(401, 'UNAUTHENTICATED', 'Authentication is required.'));
    return;
  }

  const actor = await resolveIdentity(userId, env.initialAdminClerkUserIds, users);
  if (actor.role !== 'ADMIN') {
    next(new AppError(403, 'ADMIN_REQUIRED', 'Administrator access is required.'));
    return;
  }

  const parsedBody = provisionDriverRequest.safeParse(request.body);
  if (!parsedBody.success) {
    next(new AppError(400, 'VALIDATION_ERROR', 'Request validation failed.'));
    return;
  }

  const clerkUser = await clerkClient.users.getUser(parsedBody.data.clerkUserId);
  const emailAddress = clerkUser.primaryEmailAddress?.emailAddress ?? '';
  const displayName = [clerkUser.firstName, clerkUser.lastName].filter(Boolean).join(' ') || emailAddress || 'Driver';
  await provisionDriver(parsedBody.data.clerkUserId, { displayName, emailAddress }, users);
  response.status(201).json({ data: { clerkUserId: parsedBody.data.clerkUserId, displayName, emailAddress: emailAddress || null, role: 'DRIVER' } });
});

identityRouter.get('/drivers', async (request, response, next) => {
  if (!env.clerkConfigured) {
    next(new AppError(503, 'AUTH_NOT_CONFIGURED', 'Authentication is not configured.'));
    return;
  }

  const { userId } = getAuth(request);
  if (!userId) {
    next(new AppError(401, 'UNAUTHENTICATED', 'Authentication is required.'));
    return;
  }
  const actor = await resolveIdentity(userId, env.initialAdminClerkUserIds, users);
  if (actor.role !== 'ADMIN') {
    next(new AppError(403, 'ADMIN_REQUIRED', 'Administrator access is required.'));
    return;
  }

  const parsedQuery = driverSearchQuery.partial().safeParse(request.query);
  if (!parsedQuery.success) {
    next(new AppError(400, 'VALIDATION_ERROR', 'Driver search query is invalid.'));
    return;
  }
  const drivers = await users.listDrivers(parsedQuery.data.query);
  response.status(200).json({ data: drivers.map(({ clerkUserId, displayName, emailAddress }) => ({
    clerkUserId,
    displayName: displayName || emailAddress || 'Driver',
    emailAddress: emailAddress || null
  })) });
});

identityRouter.get('/drivers/search', async (request, response, next) => {
  if (!env.clerkConfigured) {
    next(new AppError(503, 'AUTH_NOT_CONFIGURED', 'Authentication is not configured.'));
    return;
  }

  const { userId } = getAuth(request);
  if (!userId) {
    next(new AppError(401, 'UNAUTHENTICATED', 'Authentication is required.'));
    return;
  }
  const actor = await resolveIdentity(userId, env.initialAdminClerkUserIds, users);
  if (actor.role !== 'ADMIN') {
    next(new AppError(403, 'ADMIN_REQUIRED', 'Administrator access is required.'));
    return;
  }

  const parsedQuery = driverSearchQuery.safeParse(request.query);
  if (!parsedQuery.success) {
    next(new AppError(400, 'VALIDATION_ERROR', 'Search at least two characters.'));
    return;
  }
  const result = await clerkClient.users.getUserList({ query: parsedQuery.data.query, limit: 20 });
  const existingUserIds = new Set(await users.findExistingClerkUserIds(result.data.map((clerkUser) => clerkUser.id)));
  const candidates = result.data.filter((clerkUser) => !existingUserIds.has(clerkUser.id)).map((clerkUser) => {
    const emailAddress = clerkUser.primaryEmailAddress?.emailAddress ?? '';
    return {
      clerkUserId: clerkUser.id,
      displayName: [clerkUser.firstName, clerkUser.lastName].filter(Boolean).join(' ') || emailAddress || 'Clerk user',
      emailAddress: emailAddress || null
    };
  });
  response.status(200).json({ data: candidates });
});
