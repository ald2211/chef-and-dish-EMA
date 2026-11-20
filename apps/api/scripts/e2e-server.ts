import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import mongoose from 'mongoose';
import { clerkClient } from '@clerk/express';
import { UserModel } from '../src/modules/identity/infrastructure/user-model.js';

const testUri = process.env.MONGODB_TEST_URI;
const clerkSecretKey = process.env.CLERK_SECRET_KEY;
const clerkPublishableKey = process.env.CLERK_PUBLISHABLE_KEY;
const adminEmail = process.env.CLERK_TEST_ADMIN_EMAIL;
const driverEmail = process.env.CLERK_TEST_DRIVER_EMAIL;

if (!testUri || !clerkSecretKey || !clerkPublishableKey || !adminEmail || !driverEmail) {
  throw new Error('E2E environment is incomplete. Configure .env.e2e using .env.e2e.example.');
}
const target = new URL(testUri);
if (!target.hostname.endsWith('.mongodb.net') || decodeURIComponent(target.pathname.slice(1)) !== 'chef-and-dish-e2e') {
  throw new Error('Refusing E2E startup: only the dedicated Atlas database chef-and-dish-e2e is allowed.');
}
if (!clerkSecretKey.startsWith('sk_test_')) throw new Error('Refusing E2E startup without a Clerk development secret key.');
if (!clerkPublishableKey.startsWith('pk_test_')) throw new Error('Refusing E2E startup without a Clerk development publishable key.');

process.env.MONGODB_URI = testUri;
process.env.NODE_ENV = 'test';
process.env.API_PORT ??= '3001';
process.env.API_CORS_ORIGINS ??= 'http://127.0.0.1:5173';

try {
  await mongoose.connect(testUri, { serverSelectionTimeoutMS: 10_000 });
  const hello = await mongoose.connection.db?.admin().command({ hello: 1 });
  if (!hello?.setName) throw new Error('The configured Atlas test database does not report replica-set support.');

  const [adminResult, driverResult] = await Promise.all([
    clerkClient.users.getUserList({ emailAddress: [adminEmail], limit: 2 }),
    clerkClient.users.getUserList({ emailAddress: [driverEmail], limit: 2 })
  ]);
  const admin = adminResult.data.find((user) => user.primaryEmailAddress?.emailAddress.toLowerCase() === adminEmail.toLowerCase());
  const driver = driverResult.data.find((user) => user.primaryEmailAddress?.emailAddress.toLowerCase() === driverEmail.toLowerCase());
  if (!admin || !driver || admin.id === driver.id) throw new Error('Both separate Clerk development test users must exist before the E2E run.');

  await UserModel.findOneAndUpdate(
    { clerkUserId: admin.id },
    { $set: { role: 'ADMIN', active: true, displayName: [admin.firstName, admin.lastName].filter(Boolean).join(' '), emailAddress: adminEmail } },
    { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true }
  ).exec();
  await mongoose.disconnect();
} catch (error) {
  await mongoose.disconnect();
  throw error;
}

const apiProcess = spawn(process.execPath, [resolve('node_modules/tsx/dist/cli.mjs'), 'src/server.ts'], {
  cwd: process.cwd(),
  env: process.env,
  stdio: 'inherit'
});
process.once('SIGINT', () => apiProcess.kill('SIGINT'));
process.once('SIGTERM', () => apiProcess.kill('SIGTERM'));
const exitCode = await new Promise<number>((resolveExit) => {
  apiProcess.once('error', () => resolveExit(1));
  apiProcess.once('exit', (code) => resolveExit(code ?? 1));
});
process.exitCode = exitCode;
