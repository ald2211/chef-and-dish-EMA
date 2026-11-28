import mongoose from 'mongoose';
import { setTimeout as delay } from 'node:timers/promises';
import { env } from '../../shared/config/env.js';
import { logger } from '../../shared/logging/logger.js';
import { ensureUserAccessGuard } from '../../modules/identity/infrastructure/user-model.js';

let databaseInitialized = false;

export async function connectDatabase(): Promise<void> {
  await mongoose.connect(env.MONGODB_URI, { serverSelectionTimeoutMS: 3000, bufferCommands: false });
  try {
    await ensureUserAccessGuard();
    databaseInitialized = true;
  } catch (error) {
    databaseInitialized = false;
    await mongoose.disconnect();
    throw error;
  }
}

export async function connectDatabaseWithRetry(): Promise<void> {
  let retryDelayMs = 1000;
  for (;;) {
    try {
      await connectDatabase();
      logger.info('MongoDB is ready');
      return;
    } catch (error) {
      logger.warn({ errorType: error instanceof Error ? error.name : 'UnknownError', retryDelayMs }, 'MongoDB connection failed; retrying');
      await delay(retryDelayMs);
      retryDelayMs = Math.min(retryDelayMs * 2, 30_000);
    }
  }
}

export function databaseReady(): boolean {
  return databaseInitialized && mongoose.connection.readyState === 1;
}
