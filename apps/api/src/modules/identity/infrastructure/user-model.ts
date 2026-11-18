import { model, Schema } from 'mongoose';
import { userRoles, type IdentityUser } from '../domain/user.js';

const userSchema = new Schema<IdentityUser>({
  clerkUserId: { type: String, required: true, unique: true, immutable: true },
  role: { type: String, enum: userRoles, required: true },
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

export async function ensureUserAccessGuard(): Promise<void> {
  await UserAccessGuardModel.updateOne(
    { _id: 'role-management' },
    { $setOnInsert: { revision: 0 } },
    { upsert: true }
  ).exec();
}
