import type { EventRecord } from '../../events/domain/event.js';
import { indiaStartOfDay, indiaTimeZone } from '../../../shared/dates/india-calendar.js';

const dashboardDay = new Intl.DateTimeFormat('sv-SE', { timeZone: indiaTimeZone, dateStyle: 'short' });
const previewLimit = 6;
const weekCount = 12;
const dayMs = 86_400_000;

type DashboardEvent = Pick<EventRecord, 'id' | 'name' | 'startsAt' | 'location' | 'status'>;
type DailyAmount = { day: string; amountMinor: number };

export interface DashboardEventReader {
  readDashboardEvents(start: Date, end: Date, limit: number): Promise<{
    scheduled: DashboardEvent[]; active: DashboardEvent[]; unassigned: DashboardEvent[]; unassignedCount: number;
  }>;
}

export interface DashboardStockReader {
  readDashboardReturnStatus(eventIds: string[]): Promise<{ awaitingReturns: string[]; unloaded: string[]; reconciled: string[] }>;
}

export interface DashboardBillingReader {
  readDashboardCashActivity(start: Date, through: Date, zone: string): Promise<{ payments: DailyAmount[]; waivers: DailyAmount[] }>;
}

export interface DashboardUserReader {
  countAwaitingVerification(): Promise<number>;
}

function dayKey(timestamp: number) {
  return new Date(timestamp).toISOString().slice(0, 10);
}

function eventPreview({ id, name, startsAt, location, status }: DashboardEvent): DashboardEvent {
  return { id, name, startsAt, location, status };
}

function attentionGroup(events: DashboardEvent[], count = events.length) {
  return { count, events: events.slice(0, previewLimit).map(eventPreview) };
}

function totalForWeek(values: Map<string, number>, week: number) {
  let amount = 0;
  for (let day = 0; day < 7; day++) amount += values.get(dayKey(week + day * dayMs)) ?? 0;
  if (!Number.isSafeInteger(amount)) throw new Error('Dashboard amount exceeds the safe integer range.');
  return amount;
}

export async function getDashboardInsights(
  events: DashboardEventReader, stock: DashboardStockReader, billing: DashboardBillingReader, users: DashboardUserReader,
  now = new Date()
) {
  const today = dashboardDay.format(now);
  const todayUtc = Date.parse(`${today}T00:00:00Z`);
  const mondayUtc = todayUtc - ((new Date(todayUtc).getUTCDay() + 6) % 7) * dayMs;
  const firstWeek = mondayUtc - (weekCount - 1) * 7 * dayMs;
  const [eventData, cash, awaitingVerification] = await Promise.all([
    events.readDashboardEvents(indiaStartOfDay(today), indiaStartOfDay(dayKey(todayUtc + 7 * dayMs)), previewLimit),
    billing.readDashboardCashActivity(indiaStartOfDay(dayKey(firstWeek)), now, indiaTimeZone),
    users.countAwaitingVerification()
  ]);

  const returns = await stock.readDashboardReturnStatus(eventData.active.map(({ id }) => id));
  const awaiting = new Set(returns.awaitingReturns);
  const unloaded = new Set(returns.unloaded);
  const reconciled = new Set(returns.reconciled);
  const scheduled = new Map<string, DashboardEvent[]>();
  for (const event of eventData.scheduled) {
    const date = dashboardDay.format(new Date(event.startsAt));
    const dayEvents = scheduled.get(date) ?? [];
    dayEvents.push(event);
    scheduled.set(date, dayEvents);
  }
  const payments = new Map(cash.payments.map(({ day, amountMinor }) => [day, amountMinor]));
  const waivers = new Map(cash.waivers.map(({ day, amountMinor }) => [day, amountMinor]));
  return {
    schedule: Array.from({ length: 7 }, (_, index) => {
      const date = dayKey(todayUtc + index * dayMs);
      return { date, ...attentionGroup(scheduled.get(date) ?? []) };
    }),
    collections: {
      currency: 'INR' as const,
      weeks: Array.from({ length: weekCount }, (_, index) => {
        const week = firstWeek + index * 7 * dayMs;
        return { startsOn: dayKey(week), paidMinor: totalForWeek(payments, week), waivedMinor: totalForWeek(waivers, week) };
      })
    },
    attention: {
      unassigned: attentionGroup(eventData.unassigned, eventData.unassignedCount),
      awaitingReturns: attentionGroup(eventData.active.filter(({ id }) => awaiting.has(id) && !reconciled.has(id))),
      readyToReconcile: attentionGroup(eventData.active.filter(({ id }) => unloaded.has(id) && !awaiting.has(id) && !reconciled.has(id))),
      awaitingVerification
    }
  };
}
