import { AppError } from '../../../shared/errors/app-error.js';
import type { EventRepository } from './event-repository.js';
import type { EventRecord, NewEvent } from '../domain/event.js';

export interface EventCloseout {
  hasFinalizedReconciliation(eventId: string): Promise<boolean>;
  closeEvent(eventId: string, event: NewEvent): Promise<EventRecord | null>;
}

export async function updateEvent(id: string, event: NewEvent, events: EventRepository, closeout: EventCloseout) {
  const current = await events.findById(id);
  if (!current) throw new AppError(404, 'EVENT_NOT_FOUND', 'Event not found.');
  if (event.status !== current.status) {
    const canStart = current.status === 'UPCOMING' && event.status === 'ACTIVE';
    const canClose = current.status === 'ACTIVE' && event.status === 'CLOSED';
    if (!canStart && !canClose) throw new AppError(409, 'INVALID_EVENT_STATUS_TRANSITION', 'Events can only move from Upcoming to Active, then to Closed.');
    if (canClose) {
      if (!(await closeout.hasFinalizedReconciliation(id))) {
        throw new AppError(409, 'EVENT_RECONCILIATION_REQUIRED', 'Finalize event stock reconciliation before closing the event.');
      }
      const closed = await closeout.closeEvent(id, event);
      if (closed) return closed;
      throw new AppError(409, 'EVENT_STATUS_CHANGED', 'The event changed. Refresh before closing it.');
    }
  }
  const updated = await events.update(id, event, current.status);
  if (updated) return updated;
  if (current.status === 'UPCOMING' && event.status === 'ACTIVE') {
    const latest = await events.findById(id);
    if (latest?.status === 'UPCOMING' && latest.assignedDriverClerkUserIds.length === 0) {
      throw new AppError(409, 'EVENT_DRIVER_REQUIRED', 'Assign at least one driver before making this event active.');
    }
  }
  throw new AppError(409, 'EVENT_STATUS_CHANGED', 'The event changed. Refresh before saving it.');
}
