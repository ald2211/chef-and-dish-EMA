import mongoose, { Types } from 'mongoose';

export async function hasPayrollHistoryForEvent(eventId: string): Promise<boolean> {
  const entry = await mongoose.connection.collection('workerledgerentries').findOne(
    { eventId: new Types.ObjectId(eventId) },
    { projection: { _id: 1 } }
  );
  return entry !== null;
}
