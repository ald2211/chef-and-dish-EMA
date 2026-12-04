import { describe, expect, it, vi } from 'vitest';
import type { EventRecord, NewEvent } from '../domain/event.js';
import type { EventRepository } from './event-repository.js';
import { updateEvent } from './update-event.js';

const id = '64b000000000000000000001';
const eventInput: NewEvent = { name: 'Dinner', startsAt: new Date('2026-12-01T18:00:00.000Z'), location: 'Hall', status: 'ACTIVE' };

function setup(status: EventRecord['status'], reconciled = false, assignedDriverClerkUserIds: string[] = []) {
  let saved: EventRecord = { id, name: 'Dinner', startsAt: '2026-12-01T18:00:00.000Z', location: 'Hall', status, assignedDriverClerkUserIds };
  const events: EventRepository = {
    create: async () => saved,
    listForAdmin: async () => ({ events: [saved], nextCursor: null }),
    listForActor: async () => ({ events: [saved], nextCursor: null }),
    findById: async () => saved,
    findAccessibleById: async () => saved,
    update: async (_id, input) => {
      const previous = saved;
      saved = { ...saved, ...input, startsAt: input.startsAt.toISOString() };
      return { previous, event: saved };
    },
    delete: async () => true,
    assignDriver: async () => ({ previous: saved, event: saved }),
    unassignDriverFromUpcoming: async () => ({ previous: saved, event: saved }),
    countAll: async () => 1
  };
  const closeout = {
    hasFinalizedReconciliation: async () => reconciled,
    closeEvent: vi.fn(async (eventId: string, input: NewEvent) => (await events.update(eventId, input, 'ACTIVE'))?.event ?? null)
  };
  return { events, closeout };
}

describe('updateEvent status transitions', () => {
  it('reports a saved venue change once and skips title-only edits and repeated saves', async () => {
    const { events, closeout } = setup('UPCOMING', false, ['user_driver']);
    const notify = vi.fn();
    const input = { ...eventInput, status: 'UPCOMING' as const, name: 'New title' };
    await updateEvent(id, input, events, closeout, notify);
    await updateEvent(id, { ...input, location: 'New hall' }, events, closeout, notify);
    await updateEvent(id, { ...input, location: 'New hall' }, events, closeout, notify);
    expect(notify).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ location: 'New hall', assignedDriverClerkUserIds: ['user_driver'] }));
  });

  it('allows an upcoming event with an assigned driver to become active', async () => {
    const { events, closeout } = setup('UPCOMING', false, ['user_driver']);
    await expect(updateEvent(id, eventInput, events, closeout)).resolves.toMatchObject({ status: 'ACTIVE' });
  });

  it('requires finalized reconciliation before closing an active event', async () => {
    const { events, closeout } = setup('ACTIVE');
    await expect(updateEvent(id, { ...eventInput, status: 'CLOSED' }, events, closeout)).rejects.toMatchObject({ code: 'EVENT_RECONCILIATION_REQUIRED' });
  });

  it('allows closing an active event after reconciliation', async () => {
    const { events, closeout } = setup('ACTIVE', true);
    await expect(updateEvent(id, { ...eventInput, status: 'CLOSED' }, events, closeout)).resolves.toMatchObject({ status: 'CLOSED' });
    await expect(updateEvent(id, { ...eventInput, status: 'CLOSED' }, events, closeout)).resolves.toMatchObject({ status: 'CLOSED' });
    expect(closeout.closeEvent).toHaveBeenCalledOnce();
  });

  it('rejects skipping the active state', async () => {
    const { events, closeout } = setup('UPCOMING', true);
    await expect(updateEvent(id, { ...eventInput, status: 'CLOSED' }, events, closeout)).rejects.toMatchObject({ code: 'INVALID_EVENT_STATUS_TRANSITION' });
  });
});
