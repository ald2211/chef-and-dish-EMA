import { model, Schema } from 'mongoose';
import { eventStatuses, type EventRecord } from '../domain/event.js';

export type EventDocument = Omit<EventRecord, 'id' | 'startsAt'> & { startsAt: Date; reconciliationPushClaimed?: boolean };

const eventSchema = new Schema<EventDocument>({
  name: { type: String, required: true, trim: true, maxlength: 160 },
  startsAt: { type: Date, required: true },
  location: { type: String, required: true, trim: true, maxlength: 240 },
  status: { type: String, enum: eventStatuses, required: true, default: 'UPCOMING' },
  assignedDriverClerkUserIds: { type: [String], required: true, default: [] },
  reconciliationPushClaimed: Boolean
}, { timestamps: true, versionKey: false });

eventSchema.index({ assignedDriverClerkUserIds: 1, startsAt: 1 });
eventSchema.index({ assignedDriverClerkUserIds: 1, _id: -1 });
eventSchema.index({ status: 1, startsAt: 1, _id: 1 });
eventSchema.index({ startsAt: 1, _id: 1 });

export const EventModel = model<EventDocument>('Event', eventSchema);
