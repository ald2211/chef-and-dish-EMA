export const userRoles = ['ADMIN', 'DRIVER'] as const;
export type UserRole = (typeof userRoles)[number];

export interface IdentityUser {
  clerkUserId: string;
  role: UserRole | null;
  verified: boolean;
  active: boolean;
  blocked: boolean;
  displayName?: string;
  emailAddress?: string;
}

export interface AuthorizedIdentityUser extends IdentityUser {
  role: UserRole;
}

export interface SignedInProfile {
  displayName: string;
  emailAddress: string;
}

export interface UserAccessChange {
  role?: UserRole | null;
  verified?: true;
  active?: boolean;
  blocked?: boolean;
}

export interface UserAccessAudit {
  id: string;
  actorClerkUserId: string;
  targetClerkUserId: string;
  previousRole: UserRole | null;
  newRole: UserRole | null;
  previousVerified: boolean;
  newVerified: boolean;
  previousActive: boolean;
  newActive: boolean;
  previousBlocked: boolean;
  newBlocked: boolean;
  reason: string;
  createdAt: string;
}
