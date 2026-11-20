import { AppError } from '../../../shared/errors/app-error.js';
import type { EventRepository } from './event-repository.js';
import type { NewEvent } from '../domain/event.js';

export async function updateEvent(id: string, event: NewEvent, events: EventRepository) {
  const updated = await events.update(id, event);
  if (!updated) throw new AppError(404, 'EVENT_NOT_FOUND', 'Event not found.');
  return updated;
}
