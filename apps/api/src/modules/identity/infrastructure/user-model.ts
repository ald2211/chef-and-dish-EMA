import { model, Schema } from 'mongoose';
import { userRoles, type IdentityUser, type UserAccessAudit } from '../domain/user.js';

const userSchema = new Schema<IdentityUser>({
  clerkUserId: { type: String, required: true, unique: true, immutable: true },
  role: { type: String, enum: userRoles, default: null },
  verified: Boolean,
  blocked: Boolean,
  active: { type: Boolean, required: true, default: true },
  displayName: { type: String, default: '' },
  emailAddress: { type: String, default: '' }
}, { timestamps: true, versionKey: false });

userSchema.index({ role: 1, active: 1, displayName: 1 });

export const UserModel = model<IdentityUser>('IdentityUser', userSchema);

interface UserAccessGuard {
  _id: string;
  revision: number;
}

const userAccessGuardSchema = new Schema<UserAccessGuard>({
  _id: { type: String, required: true },
  revision: { type: Number, required: true, default: 0 }
}, { collection: 'identity_access_guards', versionKey: false, timestamps: false });

export const UserAccessGuardModel = model<UserAccessGuard>('IdentityUserAccessGuard', userAccessGuardSchema);

const userAccessAuditSchema = new Schema<UserAccessAudit>({
  actorClerkUserId: { type: String, required: true, immutable: true },
  targetClerkUserId: { type: String, required: true, immutable: true },
  previousRole: { type: String, enum: userRoles, default: null, immutable: true },
  newRole: { type: String, enum: userRoles, default: null, immutable: true },
  previousVerified: { type: Boolean, immutable: true },
  newVerified: { type: Boolean, immutable: true },
  previousActive: { type: Boolean, required: true, immutable: true },
  newActive: { type: Boolean, required: true, immutable: true },
  previousBlocked: { type: Boolean, immutable: true },
  newBlocked: { type: Boolean, immutable: true },
  reason: { type: String, required: true, immutable: true }
}, { collection: 'identity_access_audit', timestamps: { createdAt: true, updatedAt: false }, versionKey: false });

userAccessAuditSchema.index({ createdAt: -1, _id: -1 });
export const UserAccessAuditModel = model<UserAccessAudit>('IdentityUserAccessAudit', userAccessAuditSchema);

export async function ensureUserAccessGuard(): Promise<void> {
  await UserAccessGuardModel.updateOne(
    { _id: 'role-management' },
    { $setOnInsert: { revision: 0 } },
    { upsert: true }
  ).exec();
}
