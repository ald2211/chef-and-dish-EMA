import { AppError } from '../../../shared/errors/app-error.js';
import type { EventRepository } from './event-repository.js';
import type { EventRecord, NewEvent } from '../domain/event.js';

export function createEvent(event: NewEvent, events: EventRepository): Promise<EventRecord> {
  if (event.status === 'ACTIVE') {
    throw new AppError(409, 'EVENT_DRIVER_REQUIRED', 'Create the event as Upcoming and assign at least one driver before making it active.');
  }
  return events.create(event);
}
