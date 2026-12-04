import { getAuth } from '@clerk/express';
import type { RequestHandler } from 'express';
import { env } from '../config/env.js';
import { AppError } from '../errors/app-error.js';

const windowMs = 60_000;
const maxTrackedUsers = 5_000;

export function createUserRateLimit(maxRequests: number, clock = () => performance.now()): RequestHandler {
  const requestsByUser = new Map<string, number>();
  let resetsAt = 0;

  return (request, response, next) => {
    const userId = env.clerkConfigured ? getAuth(request).userId : null;
    if (!userId) return next();

    const now = clock();
    if (now >= resetsAt) {
      requestsByUser.clear();
      resetsAt = now + windowMs;
    }

    const requestCount = requestsByUser.get(userId) ?? 0;
    if (requestCount >= maxRequests || (requestCount === 0 && requestsByUser.size >= maxTrackedUsers)) {
      response.set('Cache-Control', 'no-store');
      response.set('Retry-After', String(Math.ceil((resetsAt - now) / 1_000)));
      return next(new AppError(429, 'RATE_LIMITED', 'Too many requests. Try again shortly.'));
    }

    requestsByUser.set(userId, requestCount + 1);
    next();
  };
}
