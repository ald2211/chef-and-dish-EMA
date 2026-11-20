import { AppError } from '../../../shared/errors/app-error.js';
import type { EventRepository } from './event-repository.js';
import type { NewEvent } from '../domain/event.js';

export interface EventCloseoutReader {
  hasFinalizedReconciliation(eventId: string): Promise<boolean>;
}

export async function updateEvent(id: string, event: NewEvent, events: EventRepository, closeout: EventCloseoutReader) {
  const current = await events.findById(id);
  if (!current) throw new AppError(404, 'EVENT_NOT_FOUND', 'Event not found.');
  if (event.status !== current.status) {
    const canStart = current.status === 'UPCOMING' && event.status === 'ACTIVE';
    const canClose = current.status === 'ACTIVE' && event.status === 'CLOSED';
    if (!canStart && !canClose) throw new AppError(409, 'INVALID_EVENT_STATUS_TRANSITION', 'Events can only move from Upcoming to Active, then to Closed.');
    if (canClose && !(await closeout.hasFinalizedReconciliation(id))) {
      throw new AppError(409, 'EVENT_RECONCILIATION_REQUIRED', 'Finalize event stock reconciliation before closing the event.');
    }
  }
  const updated = await events.update(id, event);
  if (!updated) throw new AppError(404, 'EVENT_NOT_FOUND', 'Event not found.');
  return updated;
}
