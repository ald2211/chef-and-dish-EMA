import type { DriverProfile, IdentityUser, UserAccessChange } from '../domain/user.js';

export interface UserRepository {
  findByClerkUserId(clerkUserId: string): Promise<IdentityUser | null>;
  findExistingClerkUserIds(clerkUserIds: string[]): Promise<string[]>;
  createInitialAdmin(clerkUserId: string): Promise<IdentityUser>;
  createDriverIfMissing(clerkUserId: string, profile: DriverProfile): Promise<IdentityUser>;
  listDrivers(query?: string): Promise<IdentityUser[]>;
  listUsers(): Promise<IdentityUser[]>;
  changeUserAccess(clerkUserId: string, change: UserAccessChange): Promise<IdentityUser | null>;
}
