import type { DriverProfile, IdentityUser, UserAccessAudit, UserAccessChange } from '../domain/user.js';

export interface UserRepository {
  findByClerkUserId(clerkUserId: string): Promise<IdentityUser | null>;
  findExistingClerkUserIds(clerkUserIds: string[]): Promise<string[]>;
  findDisplayNames(clerkUserIds: string[]): Promise<Array<Pick<IdentityUser, 'clerkUserId' | 'displayName'>>>;
  createInitialAdmin(clerkUserId: string): Promise<IdentityUser>;
  createDriverIfMissing(clerkUserId: string, profile: DriverProfile): Promise<IdentityUser>;
  listDrivers(query?: string): Promise<IdentityUser[]>;
  listUsers(): Promise<IdentityUser[]>;
  changeUserAccess(actorClerkUserId: string, clerkUserId: string, change: UserAccessChange, reason: string): Promise<IdentityUser | null>;
  listUserAccessAudit(limit: number): Promise<UserAccessAudit[]>;
}
