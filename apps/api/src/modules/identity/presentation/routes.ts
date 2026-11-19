import { clerkClient, getAuth } from '@clerk/express';
import { Router } from 'express';
import { z } from 'zod';
import { env } from '../../../shared/config/env.js';
import { AppError } from '../../../shared/errors/app-error.js';
import { userRoles, type UserAccessChange } from '../domain/user.js';
import { changeUserAccess } from '../application/change-user-access.js';
import { provisionDriver } from '../application/provision-driver.js';
import { resolveIdentity } from '../application/resolve-identity.js';
import { MongooseUserRepository } from '../infrastructure/mongoose-user-repository.js';

export const identityRouter = Router();

const users = new MongooseUserRepository();
const provisionDriverRequest = z.object({ clerkUserId: z.string().regex(/^user_[A-Za-z0-9]+$/) }).strict();
const inviteDriverRequest = z.object({
  displayName: z.string().trim().min(1).max(160),
  emailAddress: z.string().trim().email().max(254)
}).strict();
const driverSearchQuery = z.object({ query: z.string().trim().min(2).max(100) }).strict();
const changeUserAccessRequest = z.object({ role: z.enum(userRoles).optional(), active: z.boolean().optional(), reason: z.string().trim().min(3).max(500) })
  .strict()
  .refine((value) => value.role !== undefined || value.active !== undefined);
const driverInvitationMetadataSchema = z.object({
  chefAndDishDriver: z.object({
    role: z.literal('DRIVER'),
    displayName: z.string().trim().min(1).max(160),
    emailAddress: z.string().trim().email().max(254)
  }).strict()
}).passthrough();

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

  let user = await users.findByClerkUserId(userId);
  if (!user && env.initialAdminClerkUserIds.has(userId)) user = await users.createInitialAdmin(userId);
  if (!user) {
    const clerkUser = await clerkClient.users.getUser(userId);
    const inviteMetadata = driverInvitationMetadataSchema.safeParse(clerkUser.publicMetadata);
    if (inviteMetadata.success) {
      const invitedDriver = inviteMetadata.data.chefAndDishDriver;
      const emailIsVerified = clerkUser.emailAddresses.some((email) =>
        email.emailAddress.toLowerCase() === invitedDriver.emailAddress.toLowerCase() && email.verification?.status === 'verified'
      );
      if (emailIsVerified) {
        await provisionDriver(userId, { displayName: invitedDriver.displayName, emailAddress: invitedDriver.emailAddress }, users);
      }
    }
  }
  user = await resolveIdentity(userId, env.initialAdminClerkUserIds, users);
  response.status(200).json({ data: { clerkUserId: user.clerkUserId, role: user.role } });
});

identityRouter.get('/users', async (request, response, next) => {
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

  const records = await users.listUsers();
  const profiles = records.length ? await clerkClient.users.getUserList({ userId: records.map((user) => user.clerkUserId), limit: 100 }) : { data: [] };
  const profileById = new Map(profiles.data.map((profile) => [profile.id, profile]));
  response.status(200).json({ data: records.map((record) => {
    const profile = profileById.get(record.clerkUserId);
    const emailAddress = profile?.primaryEmailAddress?.emailAddress ?? record.emailAddress ?? null;
    const displayName = [profile?.firstName, profile?.lastName].filter(Boolean).join(' ') || record.displayName || emailAddress || record.clerkUserId;
    return { clerkUserId: record.clerkUserId, displayName, emailAddress, role: record.role, active: record.active };
  }) });
});

identityRouter.get('/users/access-audit', async (request, response, next) => {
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
  response.status(200).json({ data: await users.listUserAccessAudit(100) });
});

identityRouter.patch('/users/:clerkUserId', async (request, response, next) => {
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
  const targetId = z.string().regex(/^user_[A-Za-z0-9]+$/).safeParse(request.params.clerkUserId);
  const change = changeUserAccessRequest.safeParse(request.body);
  if (!targetId.success || !change.success) {
    next(new AppError(400, 'VALIDATION_ERROR', 'User access change is invalid.'));
    return;
  }
  const changes: UserAccessChange = {};
  if (change.data.role !== undefined) changes.role = change.data.role;
  if (change.data.active !== undefined) changes.active = change.data.active;
  const updated = await changeUserAccess(userId, targetId.data, changes, change.data.reason, users);
  response.status(200).json({ data: { clerkUserId: updated.clerkUserId, role: updated.role, active: updated.active } });
});

identityRouter.post('/drivers/invitations', async (request, response, next) => {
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

  const parsedBody = inviteDriverRequest.safeParse(request.body);
  if (!parsedBody.success) {
    next(new AppError(400, 'VALIDATION_ERROR', 'Enter a driver name and valid email address.'));
    return;
  }
  const emailAddress = parsedBody.data.emailAddress.toLowerCase();
  const existingAccounts = await clerkClient.users.getUserList({ emailAddress: [emailAddress], limit: 1 });
  if (existingAccounts.data.length) {
    next(new AppError(409, 'CLERK_ACCOUNT_EXISTS', 'This email already has a Clerk account. Search existing accounts and add it as a driver instead.'));
    return;
  }
  const existingInvitations = await clerkClient.invitations.getInvitationList({ query: emailAddress, limit: 20 });
  if (existingInvitations.data.some((invitation) => invitation.emailAddress.toLowerCase() === emailAddress && invitation.status === 'pending')) {
    next(new AppError(409, 'DRIVER_INVITATION_EXISTS', 'A pending invitation already exists for this email address.'));
    return;
  }
  const invitation = await clerkClient.invitations.createInvitation({
    emailAddress,
    ignoreExisting: false,
    notify: true,
    publicMetadata: { chefAndDishDriver: { role: 'DRIVER', displayName: parsedBody.data.displayName, emailAddress } }
  });
  response.status(201).json({ data: { id: invitation.id, emailAddress: invitation.emailAddress, status: invitation.status } });
});

identityRouter.get('/drivers/invitations', async (request, response, next) => {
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

  const result = await clerkClient.invitations.getInvitationList({ status: 'pending', limit: 100 });
  const invitations = result.data.flatMap((invitation) => {
    const metadata = driverInvitationMetadataSchema.safeParse(invitation.publicMetadata);
    if (!metadata.success) return [];
    return [{
      id: invitation.id,
      emailAddress: invitation.emailAddress,
      displayName: metadata.data.chefAndDishDriver.displayName,
      status: invitation.status
    }];
  });
  response.status(200).json({ data: invitations });
});

identityRouter.post('/drivers/invitations/:invitationId/revoke', async (request, response, next) => {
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
  const invitationId = z.string().regex(/^inv_[A-Za-z0-9]+$/).safeParse(request.params.invitationId);
  if (!invitationId.success) {
    next(new AppError(400, 'VALIDATION_ERROR', 'Invitation ID is invalid.'));
    return;
  }
  const matches = await clerkClient.invitations.getInvitationList({ query: invitationId.data, limit: 20 });
  const invitation = matches.data.find((candidate) => candidate.id === invitationId.data);
  const metadata = driverInvitationMetadataSchema.safeParse(invitation?.publicMetadata);
  if (!invitation || !metadata.success || invitation.status !== 'pending') {
    next(new AppError(404, 'DRIVER_INVITATION_NOT_FOUND', 'Pending driver invitation not found.'));
    return;
  }
  await clerkClient.invitations.revokeInvitation(invitation.id);
  response.status(204).end();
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
