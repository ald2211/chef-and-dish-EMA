import mongoose, { Types, type ClientSession } from 'mongoose';
import type { EventRepository } from '../application/event-repository.js';
import type { EventListQuery, EventPage, EventRecord, NewEvent } from '../domain/event.js';
import { EventModel } from './event-model.js';

interface EventRow {
  _id: Types.ObjectId;
  name: string;
  startsAt: Date;
  location: string;
  status?: EventRecord['status'];
  assignedDriverClerkUserIds?: string[];
}

const upcomingStatusFilter = { $or: [{ status: 'UPCOMING' as const }, { status: { $exists: false } }] };

function toRecord(row: EventRow): EventRecord {
  return {
    id: row._id.toHexString(),
    name: row.name,
    startsAt: row.startsAt.toISOString(),
    location: row.location,
    status: row.status ?? 'UPCOMING',
    assignedDriverClerkUserIds: row.assignedDriverClerkUserIds ?? []
  };
}

export class MongooseEventRepository implements EventRepository {
  async create(event: NewEvent): Promise<EventRecord> {
    const row = await EventModel.create({ ...event, assignedDriverClerkUserIds: [] });
    return toRecord({
      _id: row._id,
      name: row.name,
      startsAt: row.startsAt,
      location: row.location,
      status: row.status,
      assignedDriverClerkUserIds: row.assignedDriverClerkUserIds
    });
  }

  async listForAdmin(query: EventListQuery): Promise<EventPage> {
    const escapedSearch = query.search?.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    let request = EventModel.find();
    if (query.status === 'UPCOMING') request = request.and([upcomingStatusFilter]);
    else if (query.status) request = request.where('status').equals(query.status);
    if (escapedSearch) request = request.or([
      { name: { $regex: escapedSearch, $options: 'i' } },
      { location: { $regex: escapedSearch, $options: 'i' } }
    ]);
    if (query.page !== undefined) {
      const count = await EventModel.countDocuments(request.getFilter()).exec();
      const totalPages = Math.max(1, Math.ceil(count / query.limit));
      const page = Math.min(query.page, totalPages);
      const rows = await request.sort({ _id: -1 }).skip((page - 1) * query.limit).limit(query.limit).lean<EventRow[]>().exec();
      return { events: rows.map(toRecord), nextCursor: page < totalPages ? rows.at(-1)?._id.toHexString() ?? null : null, page, totalPages };
    }
    if (query.after) request = request.merge({ _id: { $lt: new Types.ObjectId(query.after) } });
    const rows = await request.sort({ _id: -1 }).limit(query.limit + 1).lean<EventRow[]>().exec();
    const hasMore = rows.length > query.limit;
    const events = rows.slice(0, query.limit).map(toRecord);
    return { events, nextCursor: hasMore ? rows[query.limit - 1]?._id.toHexString() ?? null : null };
  }

  async listForActor(role: 'ADMIN' | 'DRIVER', clerkUserId: string): Promise<EventRecord[]> {
    const filter = role === 'ADMIN' ? {} : { assignedDriverClerkUserIds: clerkUserId };
    const rows = await EventModel.find(filter).sort({ startsAt: 1, _id: 1 }).lean<EventRow[]>().exec();
    return rows.map(toRecord);
  }

  async findAccessibleById(id: string, role: 'ADMIN' | 'DRIVER', clerkUserId: string): Promise<EventRecord | null> {
    const filter = role === 'ADMIN'
      ? { _id: new Types.ObjectId(id) }
      : { _id: new Types.ObjectId(id), assignedDriverClerkUserIds: clerkUserId };
    const row = await EventModel.findOne(filter).lean<EventRow>().exec();
    return row ? toRecord(row) : null;
  }

  async findById(id: string): Promise<EventRecord | null> {
    const row = await EventModel.findById(new Types.ObjectId(id)).lean<EventRow>().exec();
    return row ? toRecord(row) : null;
  }

  async listByIds(ids: string[]): Promise<EventRecord[]> {
    if (!ids.length) return [];
    const rows = await EventModel.find({ _id: { $in: ids.map((id) => new Types.ObjectId(id)) } }).lean<EventRow[]>().exec();
    return rows.map(toRecord);
  }

  async update(id: string, event: NewEvent, expectedStatus: EventRecord['status']): Promise<EventRecord | null> {
    const statusFilter = expectedStatus === 'UPCOMING'
      ? upcomingStatusFilter
      : { status: expectedStatus };
    const driverFilter = expectedStatus === 'UPCOMING' && event.status === 'ACTIVE'
      ? { 'assignedDriverClerkUserIds.0': { $exists: true } }
      : {};
    const row = await EventModel.findOneAndUpdate(
      { _id: new Types.ObjectId(id), ...statusFilter, ...driverFilter },
      { $set: event },
      { returnDocument: 'after', runValidators: true }
    ).lean<EventRow>().exec();
    return row ? toRecord(row) : null;
  }

  async closeWithStockRelease(id: string, event: NewEvent, release: (session: ClientSession) => Promise<void>): Promise<EventRecord | null> {
    return mongoose.connection.transaction(async (session) => {
      const row = await EventModel.findOneAndUpdate(
        { _id: new Types.ObjectId(id), status: 'ACTIVE' },
        { $set: { ...event, status: 'CLOSED' } },
        { new: true, runValidators: true, session }
      ).lean<EventRow>().exec();
      if (!row) {
        const closed = await EventModel.findOne({ _id: new Types.ObjectId(id), status: 'CLOSED' }).session(session).lean<EventRow>().exec();
        return closed ? toRecord(closed) : null;
      }
      await release(session);
      return toRecord(row);
    });
  }

  async delete(id: string): Promise<boolean> {
    const result = await EventModel.deleteOne({ _id: new Types.ObjectId(id) }).exec();
    return result.deletedCount === 1;
  }

  async assignDriver(id: string, clerkUserId: string): Promise<EventRecord | null> {
    const row = await EventModel.findByIdAndUpdate(
      { _id: new Types.ObjectId(id), status: { $ne: 'CLOSED' } },
      { $addToSet: { assignedDriverClerkUserIds: clerkUserId } },
      { new: true, runValidators: true }
    ).lean<EventRow>().exec();
    return row ? toRecord(row) : null;
  }

  async unassignDriverFromUpcoming(id: string, clerkUserId: string): Promise<EventRecord | null> {
    const row = await EventModel.findOneAndUpdate(
      { _id: new Types.ObjectId(id), ...upcomingStatusFilter },
      { $pull: { assignedDriverClerkUserIds: clerkUserId } },
      { returnDocument: 'after', runValidators: true }
    ).lean<EventRow>().exec();
    return row ? toRecord(row) : null;
  }

  countAll(): Promise<number> {
    return EventModel.countDocuments({}).exec();
  }
}
