import { AppError } from '../../../shared/errors/app-error.js';
import type { UserRepository } from '../../identity/application/user-repository.js';
import type { EventRepository } from './event-repository.js';

export async function assignDriver(eventId: string, driverClerkUserId: string, users: UserRepository, events: EventRepository): Promise<boolean> {
  const driver = await users.findByClerkUserId(driverClerkUserId);
  if (!driver || !driver.verified || !driver.active || driver.blocked || driver.role !== 'DRIVER') {
    throw new AppError(422, 'DRIVER_NOT_AVAILABLE', 'The selected account is not an active driver.');
  }

  const existingEvent = await events.findById(eventId);
  if (!existingEvent) throw new AppError(404, 'EVENT_NOT_FOUND', 'Event not found.');
  if (existingEvent.status === 'CLOSED') throw new AppError(409, 'EVENT_CLOSED', 'Drivers cannot be assigned to a closed event.');
  const event = await events.assignDriver(eventId, driverClerkUserId);
  if (!event) throw new AppError(409, 'EVENT_CLOSED', 'Drivers cannot be assigned to a closed event.');
  return !event.previous.assignedDriverClerkUserIds.includes(driverClerkUserId);
}
