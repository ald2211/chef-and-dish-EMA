export const eventStatuses = ['UPCOMING', 'ACTIVE', 'CLOSED'] as const;
export type EventStatus = (typeof eventStatuses)[number];

export interface EventRecord {
  id: string;
  name: string;
  startsAt: string;
  location: string;
  status: EventStatus;
  assignedDriverClerkUserIds: string[];
}

export interface NewEvent {
  name: string;
  startsAt: Date;
  location: string;
  status: EventStatus;
}

export interface EventListQuery {
  search?: string;
  searchNameOnly?: boolean;
  status?: EventStatus;
  startsOnOrAfter?: Date;
  startsBefore?: Date;
  limit: number;
  after?: string;
  page?: number;
}

export interface EventPage {
  events: EventRecord[];
  nextCursor: string | null;
  page?: number;
  totalPages?: number;
}
