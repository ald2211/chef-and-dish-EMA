import mongoose from 'mongoose';
import { env } from '../../shared/config/env.js';
import { ensureUserAccessGuard } from '../../modules/identity/infrastructure/user-model.js';

let databaseInitialized = false;

export async function connectDatabase(): Promise<void> {
  await mongoose.connect(env.MONGODB_URI, { serverSelectionTimeoutMS: 3000 });
  try {
    await ensureUserAccessGuard();
    databaseInitialized = true;
  } catch (error) {
    databaseInitialized = false;
    await mongoose.disconnect();
    throw error;
  }
}

export function databaseReady(): boolean {
  return databaseInitialized && mongoose.connection.readyState === 1;
}
