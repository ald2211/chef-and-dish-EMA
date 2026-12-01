import { AppError } from '../../../shared/errors/app-error.js';
import type { IdentityUser, UserAccessChange } from '../domain/user.js';
import type { UserRepository } from './user-repository.js';

export function nextUserAccess(current: IdentityUser, change: UserAccessChange) {
  if (change.role && !current.verified) {
    throw new AppError(409, 'USER_VERIFICATION_REQUIRED', 'Verify this account before assigning a role.');
  }
  return {
    role: change.role === undefined ? current.role : change.role,
    verified: change.verified ?? current.verified,
    active: change.active ?? current.active,
    blocked: change.blocked ?? current.blocked
  };
}

export async function changeUserAccess(
  actorClerkUserId: string,
  targetClerkUserId: string,
  change: UserAccessChange,
  reason: string,
  users: Pick<UserRepository, 'changeUserAccess'>
) {
  if (actorClerkUserId === targetClerkUserId) {
    throw new AppError(409, 'SELF_ACCESS_CHANGE_DENIED', 'Administrators cannot change their own role or access status.');
  }
  const user = await users.changeUserAccess(actorClerkUserId, targetClerkUserId, change, reason);
  if (!user) throw new AppError(404, 'USER_NOT_FOUND', 'Application user not found.');
  return user;
}
