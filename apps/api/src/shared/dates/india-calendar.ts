export const indiaTimeZone = 'Asia/Kolkata';

export function indiaStartOfDay(day: string): Date {
  return new Date(`${day}T00:00:00+05:30`);
}

export function indiaEndOfDayExclusive(day: string): Date {
  const nextDay = indiaStartOfDay(day);
  nextDay.setUTCDate(nextDay.getUTCDate() + 1);
  return nextDay;
}
