import type { EventCursorQuery, EventListQuery, EventPage, EventRecord, NewEvent } from '../domain/event.js';

export interface EventWrite {
  previous: EventRecord;
  event: EventRecord;
}

export interface EventRepository {
  create(event: NewEvent): Promise<EventRecord>;
  listForAdmin(query: EventListQuery): Promise<EventPage>;
  listForActor(role: 'ADMIN' | 'DRIVER', clerkUserId: string, query: EventCursorQuery): Promise<EventPage>;
  findById(id: string): Promise<EventRecord | null>;
  findAccessibleById(id: string, role: 'ADMIN' | 'DRIVER', clerkUserId: string): Promise<EventRecord | null>;
  update(id: string, event: NewEvent, expectedStatus: EventRecord['status']): Promise<EventWrite | null>;
  delete(id: string): Promise<boolean>;
  assignDriver(id: string, clerkUserId: string): Promise<EventWrite | null>;
  unassignDriverFromUpcoming(id: string, clerkUserId: string): Promise<EventWrite | null>;
  countAll(): Promise<number>;
}
