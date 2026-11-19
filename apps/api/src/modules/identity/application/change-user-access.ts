import { AppError } from '../../../shared/errors/app-error.js';
import type { UserAccessChange } from '../domain/user.js';
import type { UserRepository } from './user-repository.js';

export async function changeUserAccess(
  actorClerkUserId: string,
  targetClerkUserId: string,
  change: UserAccessChange,
  reason: string,
  users: UserRepository
) {
  if (actorClerkUserId === targetClerkUserId) {
    throw new AppError(409, 'SELF_ACCESS_CHANGE_DENIED', 'Administrators cannot change their own role or access status.');
  }
  const user = await users.changeUserAccess(actorClerkUserId, targetClerkUserId, change, reason);
  if (!user) throw new AppError(404, 'USER_NOT_FOUND', 'Application user not found.');
  return user;
}
