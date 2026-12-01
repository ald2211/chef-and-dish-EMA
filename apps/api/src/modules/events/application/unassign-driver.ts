import { AppError } from '../../../shared/errors/app-error.js';
import type { EventRepository } from './event-repository.js';

export async function unassignDriver(
  eventId: string,
  clerkUserId: string,
  events: Pick<EventRepository, 'unassignDriverFromUpcoming' | 'findById'>
) {
  const event = await events.unassignDriverFromUpcoming(eventId, clerkUserId);
  if (event) return event;

  if (!await events.findById(eventId)) throw new AppError(404, 'EVENT_NOT_FOUND', 'Event not found.');
  throw new AppError(409, 'EVENT_NOT_UPCOMING', 'Drivers can only be removed from upcoming events.');
}
