import { AppError } from '../../../shared/errors/app-error.js';
import type { AuthorizedIdentityUser, IdentityUser } from '../domain/user.js';
import type { UserRepository } from './user-repository.js';

export async function resolveIdentity(
  clerkUserId: string,
  initialAdminClerkUserIds: ReadonlySet<string>,
  users: Pick<UserRepository, 'findByClerkUserId' | 'createInitialAdmin'>,
  registerSignedInUser?: () => Promise<IdentityUser>
): Promise<AuthorizedIdentityUser> {
  const existing = await users.findByClerkUserId(clerkUserId);
  const user = existing ?? (initialAdminClerkUserIds.has(clerkUserId) ? await users.createInitialAdmin(clerkUserId) : await registerSignedInUser?.());

  if (user?.blocked) throw new AppError(403, 'USER_BLOCKED', 'This account is blocked.');
  if (user && !user.active) throw new AppError(403, 'USER_INACTIVE', 'This account is inactive.');
  if (!user?.verified) throw new AppError(403, 'USER_NOT_PROVISIONED', 'This account is awaiting administrator verification.');
  if (!user.role) throw new AppError(403, 'USER_ROLE_REQUIRED', 'An administrator needs to assign an application role.');

  return { ...user, role: user.role };
}
