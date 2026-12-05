import { clerkClient, getAuth } from '@clerk/express';
import { Router } from 'express';
import { z } from 'zod';
import { env } from '../../../shared/config/env.js';
import { AppError } from '../../../shared/errors/app-error.js';
import { createUserRateLimit } from '../../../shared/http/user-rate-limit.js';
import { userRoles, type UserAccessChange } from '../domain/user.js';
import { changeUserAccess } from '../application/change-user-access.js';
import { resolveIdentity } from '../application/resolve-identity.js';
import { MongooseUserRepository } from '../infrastructure/mongoose-user-repository.js';

export const identityRouter = Router();

const users = new MongooseUserRepository();
const invitationPaths = ['/users/invitations', '/drivers/invitations'];
const invitationWriteLimit = createUserRateLimit(10);
const inviteUserRequest = z.object({
  displayName: z.string().trim().min(1).max(160),
  emailAddress: z.string().trim().email().max(254)
}).strict();
const driverSearchQuery = z.object({ query: z.string().trim().min(2).max(100) }).strict();
const usersQuery = z.object({
  query: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER - 100).default(0)
}).strict();
const changeUserAccessRequest = z.object({
  role: z.enum(userRoles).nullable().optional(),
  verified: z.literal(true).optional(),
  active: z.boolean().optional(),
  blocked: z.boolean().optional(),
  reason: z.string().trim().min(3).max(500)
}).strict().refine((change) =>
  change.role !== undefined || change.verified !== undefined || change.active !== undefined || change.blocked !== undefined
);
const invitationMetadataSchema = z.object({
  chefAndDishInvitation: inviteUserRequest.optional(),
  chefAndDishDriver: inviteUserRequest.extend({ role: z.literal('DRIVER').optional() }).optional()
}).passthrough();

function invitationProfile(metadata: unknown) {
  const parsed = invitationMetadataSchema.safeParse(metadata);
  return parsed.data?.chefAndDishInvitation ?? parsed.data?.chefAndDishDriver;
}

type ClerkAccount = Awaited<ReturnType<typeof clerkClient.users.getUser>>;

function accountProfile(account: ClerkAccount) {
  const emailAddress = account.primaryEmailAddress?.emailAddress ?? '';
  const displayName = [account.firstName, account.lastName].filter(Boolean).join(' ');
  return { displayName, emailAddress };
}

function hasSignedIn(account: ClerkAccount): boolean {
  return Boolean(account.lastSignInAt || account.lastActiveAt);
}

identityRouter.get('/me', async (request, response, next) => {
  response.set('Cache-Control', 'private, no-store');
  if (!env.clerkConfigured) {
    next(new AppError(503, 'AUTH_NOT_CONFIGURED', 'Authentication is not configured.'));
    return;
  }

  const { userId } = getAuth(request);
  if (!userId) {
    next(new AppError(401, 'UNAUTHENTICATED', 'Authentication is required.'));
    return;
  }

  const user = await resolveIdentity(userId, env.initialAdminClerkUserIds, users, async () =>
    users.registerSignedInUser(userId, accountProfile(await clerkClient.users.getUser(userId)))
  );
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

  const query = usersQuery.parse(request.query);
  const { data: profiles, totalCount } = await clerkClient.users.getUserList({
    limit: query.limit, offset: query.offset, orderBy: '-created_at',
    ...(query.query ? { query: query.query } : {})
  });
  const records = await users.findByClerkUserIds(profiles.map((profile) => profile.id));
  const byId = new Map(records.map((record) => [record.clerkUserId, record]));
  const data = profiles.flatMap((profile) => {
    const record = byId.get(profile.id);
    if (!record && !hasSignedIn(profile)) return [];
    const { displayName, emailAddress } = accountProfile(profile);
    return [{
      clerkUserId: profile.id,
      displayName: displayName || record?.displayName || emailAddress || 'Account',
      emailAddress: emailAddress || record?.emailAddress || null,
      lastSignedInAt: profile.lastSignInAt ? new Date(profile.lastSignInAt).toISOString() : null,
      role: record?.role ?? null,
      verified: record?.verified ?? false,
      active: record?.active ?? true,
      blocked: record?.blocked ?? false
    }];
  });
  const nextOffset = query.offset + profiles.length;
  response.set('Cache-Control', 'private, no-store').status(200).json({ data, pagination: { nextOffset: profiles.length && nextOffset < totalCount ? nextOffset : null } });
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
  response.set('Cache-Control', 'private, no-store').status(200).json({ data: await users.listUserAccessAudit(100) });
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
  if (change.data.verified !== undefined) changes.verified = change.data.verified;
  if (change.data.active !== undefined) changes.active = change.data.active;
  if (change.data.blocked !== undefined) changes.blocked = change.data.blocked;
  const target = targetId.data;
  if (!await users.findByClerkUserId(target)) {
    const { data: profiles } = await clerkClient.users.getUserList({ userId: [target], limit: 1 });
    const profile = profiles[0];
    if (!profile || !hasSignedIn(profile)) throw new AppError(404, 'USER_NOT_FOUND', 'Signed-in account not found.');
    await users.registerSignedInUser(target, accountProfile(profile));
  }
  const updated = await changeUserAccess(userId, target, changes, change.data.reason, users);
  response.status(200).json({ data: {
    clerkUserId: updated.clerkUserId, role: updated.role, verified: updated.verified, active: updated.active, blocked: updated.blocked
  } });
});

identityRouter.post(invitationPaths, invitationWriteLimit, async (request, response, next) => {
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

  const parsedBody = inviteUserRequest.safeParse(request.body);
  if (!parsedBody.success) {
    next(new AppError(400, 'VALIDATION_ERROR', 'Enter a name and valid email address.'));
    return;
  }
  const emailAddress = parsedBody.data.emailAddress.toLowerCase();
  const existingAccounts = await clerkClient.users.getUserList({ emailAddress: [emailAddress], limit: 1 });
  if (existingAccounts.data.length) {
    next(new AppError(409, 'CLERK_ACCOUNT_EXISTS', 'This email already has an account. Ask them to sign in, then verify them in User Management.'));
    return;
  }
  const existingInvitations = await clerkClient.invitations.getInvitationList({ query: emailAddress, limit: 20 });
  if (existingInvitations.data.some((invitation) => invitation.emailAddress.toLowerCase() === emailAddress && invitation.status === 'pending')) {
    next(new AppError(409, 'DRIVER_INVITATION_EXISTS', 'A pending invitation already exists for this email address.'));
    return;
  }
  const requestOrigin = request.get('Origin');
  const frontendOrigin = env.corsOrigins.find((origin) => origin === requestOrigin) ?? env.corsOrigins[0];
  const redirectUrl = frontendOrigin ? URL.parse('/', frontendOrigin)?.href : undefined;
  const invitation = await clerkClient.invitations.createInvitation({
    emailAddress,
    ignoreExisting: false,
    notify: true,
    ...(redirectUrl ? { redirectUrl } : {}),
    publicMetadata: { chefAndDishInvitation: { displayName: parsedBody.data.displayName, emailAddress } }
  });
  response.status(201).json({ data: { id: invitation.id, emailAddress: invitation.emailAddress, status: invitation.status } });
});

identityRouter.get(invitationPaths, async (request, response, next) => {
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
    const profile = invitationProfile(invitation.publicMetadata);
    if (!profile || invitation.status !== 'pending') return [];
    return [{
      id: invitation.id,
      emailAddress: invitation.emailAddress,
      displayName: profile.displayName,
      status: invitation.status
    }];
  });
  response.status(200).json({ data: invitations });
});

identityRouter.post(invitationPaths.map((path) => `${path}/:invitationId/revoke`), invitationWriteLimit, async (request, response, next) => {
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
  if (!invitation || invitation.status !== 'pending' || !invitationProfile(invitation.publicMetadata)) {
    next(new AppError(404, 'DRIVER_INVITATION_NOT_FOUND', 'Pending invitation not found.'));
    return;
  }
  await clerkClient.invitations.revokeInvitation(invitation.id);
  response.status(204).end();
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
