import dotenv from 'dotenv';
import { resolve } from 'node:path';
import { z } from 'zod';

dotenv.config({ path: resolve(process.cwd(), '../../.env') });

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  API_CORS_ORIGINS: z.string().default('http://localhost:5173')
    .transform((origins) => origins.split(',').map((origin) => origin.trim()).filter(Boolean)),
  MONGODB_URI: z.string().min(1),
  SENTRY_DSN: z.string().default(''),
  CLERK_PUBLISHABLE_KEY: z.string().default(''),
  CLERK_SECRET_KEY: z.string().default(''),
  INITIAL_ADMIN_CLERK_USER_IDS: z.string().default(''),
  WEB_PUSH_PUBLIC_KEY: z.string().regex(/^(?:B[A-Za-z0-9_-]{86})?$/).default(''),
  WEB_PUSH_PRIVATE_KEY: z.string().regex(/^(?:[A-Za-z0-9_-]{43})?$/).default(''),
  WEB_PUSH_SUBJECT: z.string().regex(/^(?:mailto:[^\s@]+@[^\s@]+|https:\/\/[^\s]+)?$/).default('')
}).strict().superRefine((value, context) => {
  if (value.NODE_ENV === 'production' && (
    !value.API_CORS_ORIGINS.length || value.API_CORS_ORIGINS.some((origin) => {
      const url = URL.parse(origin);
      return url?.protocol !== 'https:' || url.origin !== origin;
    })
  )) {
    context.addIssue({ code: 'custom', path: ['API_CORS_ORIGINS'], message: 'Provide at least one exact HTTPS workspace origin.' });
  }
  if (Boolean(value.CLERK_PUBLISHABLE_KEY) !== Boolean(value.CLERK_SECRET_KEY)) {
    context.addIssue({ code: 'custom', path: ['CLERK_PUBLISHABLE_KEY'], message: 'Both Clerk keys must be configured together.' });
  }
  const pushFields = [value.WEB_PUSH_PUBLIC_KEY, value.WEB_PUSH_PRIVATE_KEY, value.WEB_PUSH_SUBJECT];
  if (pushFields.some(Boolean) && !pushFields.every(Boolean)) {
    context.addIssue({ code: 'custom', path: ['WEB_PUSH_PUBLIC_KEY'], message: 'Configure both VAPID keys and the contact subject together.' });
  }
});

const parsed = envSchema.safeParse({
  NODE_ENV: process.env.NODE_ENV,
  API_PORT: process.env.API_PORT ?? process.env.PORT,
  API_CORS_ORIGINS: process.env.API_CORS_ORIGINS,
  MONGODB_URI: process.env.MONGODB_URI,
  SENTRY_DSN: process.env.SENTRY_DSN,
  CLERK_PUBLISHABLE_KEY: process.env.CLERK_PUBLISHABLE_KEY,
  CLERK_SECRET_KEY: process.env.CLERK_SECRET_KEY,
  INITIAL_ADMIN_CLERK_USER_IDS: process.env.INITIAL_ADMIN_CLERK_USER_IDS,
  WEB_PUSH_PUBLIC_KEY: process.env.WEB_PUSH_PUBLIC_KEY,
  WEB_PUSH_PRIVATE_KEY: process.env.WEB_PUSH_PRIVATE_KEY,
  WEB_PUSH_SUBJECT: process.env.WEB_PUSH_SUBJECT
});
if (!parsed.success) {
  throw new Error(`Invalid environment configuration: ${parsed.error.issues.map((issue) => issue.path.join('.')).join(', ')}`);
}

export const env = {
  ...parsed.data,
  clerkConfigured: Boolean(parsed.data.CLERK_PUBLISHABLE_KEY && parsed.data.CLERK_SECRET_KEY),
  webPushConfigured: Boolean(parsed.data.WEB_PUSH_PUBLIC_KEY),
  corsOrigins: parsed.data.API_CORS_ORIGINS,
  initialAdminClerkUserIds: new Set(parsed.data.INITIAL_ADMIN_CLERK_USER_IDS.split(',').map((id) => id.trim()).filter(Boolean))
};
