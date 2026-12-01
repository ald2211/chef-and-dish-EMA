import type { IdentityUser, SignedInProfile, UserAccessAudit, UserAccessChange } from '../domain/user.js';

export interface UserRepository {
  findByClerkUserId(clerkUserId: string): Promise<IdentityUser | null>;
  findByClerkUserIds(clerkUserIds: string[]): Promise<IdentityUser[]>;
  findDisplayNames(clerkUserIds: string[]): Promise<Array<Pick<IdentityUser, 'clerkUserId' | 'displayName'>>>;
  createInitialAdmin(clerkUserId: string): Promise<IdentityUser>;
  registerSignedInUser(clerkUserId: string, profile: SignedInProfile): Promise<IdentityUser>;
  listDrivers(query?: string): Promise<IdentityUser[]>;
  changeUserAccess(actorClerkUserId: string, clerkUserId: string, change: UserAccessChange, reason: string): Promise<IdentityUser | null>;
  listUserAccessAudit(limit: number): Promise<UserAccessAudit[]>;
}
