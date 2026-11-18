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
