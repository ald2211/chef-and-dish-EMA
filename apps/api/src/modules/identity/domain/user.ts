export const userRoles = ['ADMIN', 'DRIVER'] as const;
export type UserRole = (typeof userRoles)[number];

export interface IdentityUser {
  clerkUserId: string;
  role: UserRole;
  active: boolean;
  displayName?: string;
  emailAddress?: string;
}

export interface DriverProfile {
  displayName: string;
  emailAddress: string;
}

export interface UserAccessChange {
  role?: UserRole;
  active?: boolean;
}

export interface UserAccessAudit {
  id: string;
  actorClerkUserId: string;
  targetClerkUserId: string;
  previousRole: UserRole;
  newRole: UserRole;
  previousActive: boolean;
  newActive: boolean;
  reason: string;
  createdAt: string;
}
