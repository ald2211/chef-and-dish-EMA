import type { EventListQuery, EventPage, EventRecord, NewEvent } from '../domain/event.js';

export interface EventRepository {
  create(event: NewEvent): Promise<EventRecord>;
  listForAdmin(query: EventListQuery): Promise<EventPage>;
  listForActor(role: 'ADMIN' | 'DRIVER', clerkUserId: string): Promise<EventRecord[]>;
  findById(id: string): Promise<EventRecord | null>;
  findAccessibleById(id: string, role: 'ADMIN' | 'DRIVER', clerkUserId: string): Promise<EventRecord | null>;
  update(id: string, event: NewEvent, expectedStatus: EventRecord['status']): Promise<EventRecord | null>;
  delete(id: string): Promise<boolean>;
  assignDriver(id: string, clerkUserId: string): Promise<EventRecord | null>;
  unassignDriverFromUpcoming(id: string, clerkUserId: string): Promise<EventRecord | null>;
  countAll(): Promise<number>;
}
