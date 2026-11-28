export function toISODate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function fromISODate(value: string): Date {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, (month ?? 1) - 1, day ?? 1);
}

export function todayISO(): string {
  return toISODate(new Date());
}

export function addDays(value: string, days: number): string {
  const date = fromISODate(value);
  date.setDate(date.getDate() + days);
  return toISODate(date);
}

export function addMonths(value: string, months: number): string {
  const date = fromISODate(value);
  const day = date.getDate();
  date.setDate(1);
  date.setMonth(date.getMonth() + months);
  const lastDay = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
  date.setDate(Math.min(day, lastDay));
  return toISODate(date);
}

export function startOfWeek(value: string): string {
  const date = fromISODate(value);
  const day = date.getDay(); // 0 Sunday ... 6 Saturday
  const mondayOffset = day === 0 ? -6 : 1 - day;
  date.setDate(date.getDate() + mondayOffset);
  return toISODate(date);
}

export function weekDates(value: string): string[] {
  const start = startOfWeek(value);
  return Array.from({ length: 7 }, (_, index) => addDays(start, index));
}

export function monthGrid(value: string): string[] {
  const date = fromISODate(value);
  const first = new Date(date.getFullYear(), date.getMonth(), 1);
  const start = startOfWeek(toISODate(first));
  return Array.from({ length: 42 }, (_, index) => addDays(start, index));
}

export function formatMonthYear(value: string): string {
  return new Intl.DateTimeFormat(undefined, {
    month: "long",
    year: "numeric",
  }).format(fromISODate(value));
}

export function formatDayHeader(value: string): string {
  return new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(fromISODate(value));
}

export function formatFullDate(value: string): string {
  return new Intl.DateTimeFormat(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  }).format(fromISODate(value));
}

export function formatShortDate(value: string): string {
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
  }).format(fromISODate(value));
}

export function isToday(value: string): boolean {
  return value === todayISO();
}

export function isWeekend(value: string): boolean {
  const day = fromISODate(value).getDay();
  return day === 0 || day === 6;
}

export function daysBetween(start: string, end: string): number {
  return Math.round(
    (fromISODate(end).getTime() - fromISODate(start).getTime()) / 86_400_000,
  );
}
