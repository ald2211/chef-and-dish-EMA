import type { DriverProfile, IdentityUser } from '../domain/user.js';

export interface UserRepository {
  findByClerkUserId(clerkUserId: string): Promise<IdentityUser | null>;
  findExistingClerkUserIds(clerkUserIds: string[]): Promise<string[]>;
  createInitialAdmin(clerkUserId: string): Promise<IdentityUser>;
  createDriverIfMissing(clerkUserId: string, profile: DriverProfile): Promise<IdentityUser>;
  listDrivers(query?: string): Promise<IdentityUser[]>;
}
