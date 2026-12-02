import { AppError } from '../../../shared/errors/app-error.js';
import type { EventRepository } from './event-repository.js';
import type { EventRecord, NewEvent } from '../domain/event.js';

export function createEvent(event: NewEvent, events: EventRepository): Promise<EventRecord> {
  if (event.status === 'ACTIVE') {
    throw new AppError(409, 'EVENT_DRIVER_REQUIRED', 'Create the event as Upcoming and assign at least one driver before making it active.');
  }
  if (event.startsAt.getTime() < Date.now()) {
    throw new AppError(400, 'EVENT_START_IN_PAST', 'Choose a start date and time in the future.');
  }
  return events.create(event);
}
