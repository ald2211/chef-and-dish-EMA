import { describe, expect, it, vi } from 'vitest';
import type { EventRecord } from '../../events/domain/event.js';
import { getDashboardInsights } from './get-dashboard-insights.js';

const now = new Date('2026-12-06T19:10:00.000Z');
const event: EventRecord = {
  id: 'return', name: 'Dinner', startsAt: '2026-12-06T18:30:00.000Z',
  location: 'Hall', status: 'ACTIVE', assignedDriverClerkUserIds: ['user_driver']
};

describe('get dashboard insights', () => {
  it('uses India-local dates, keeps previews bounded and separates cash receipts from waivers', async () => {
    const scheduled = Array.from({ length: 8 }, (_, index) => ({ ...event, id: String(index) }));
    const active = ['return', 'ready', 'already', 'not-unloaded'].map((id) => ({ ...event, id }));
    const readDashboardEvents = vi.fn(async () => ({ scheduled, active, unassigned: [scheduled[0]!], unassignedCount: 8 }));
    const readDashboardCashActivity = vi.fn(async () => ({
      payments: [{ day: '2026-12-06', amountMinor: 50_000 }, { day: '2026-12-07', amountMinor: 100_000 }],
      waivers: [{ day: '2026-12-07', amountMinor: 10_000 }]
    }));
    const readDashboardReturnStatus = vi.fn(async () => ({
      awaitingReturns: ['return'], unloaded: ['return', 'ready', 'already'], reconciled: ['already']
    }));

    const result = await getDashboardInsights({ readDashboardEvents }, { readDashboardReturnStatus },
      { readDashboardCashActivity }, { countAwaitingVerification: async () => 2 }, now);

    expect(readDashboardEvents).toHaveBeenCalledWith(new Date('2026-12-06T18:30:00Z'), new Date('2026-12-13T18:30:00Z'), 6);
    expect(readDashboardCashActivity).toHaveBeenCalledWith(new Date('2026-09-20T18:30:00Z'), now, 'Asia/Kolkata');
    expect(readDashboardReturnStatus).toHaveBeenCalledWith(['return', 'ready', 'already', 'not-unloaded']);
    expect(result.schedule).toHaveLength(7);
    expect(result.schedule[0]).toMatchObject({ date: '2026-12-07', count: 8 });
    expect(result.schedule[0]?.events).toHaveLength(6);
    expect(result.schedule[0]?.events[0]).not.toHaveProperty('assignedDriverClerkUserIds');
    expect(result.schedule[1]).toEqual({ date: '2026-12-08', count: 0, events: [] });
    expect(result.collections.weeks).toHaveLength(12);
    expect(result.collections.weeks.slice(-2)).toEqual([
      { startsOn: '2026-11-30', paidMinor: 50_000, waivedMinor: 0 },
      { startsOn: '2026-12-07', paidMinor: 100_000, waivedMinor: 10_000 }
    ]);
    expect(result.attention).toMatchObject({
      awaitingVerification: 2, unassigned: { count: 8 },
      awaitingReturns: { count: 1, events: [{ id: 'return' }] },
      readyToReconcile: { count: 1, events: [{ id: 'ready' }] }
    });
  });
});
