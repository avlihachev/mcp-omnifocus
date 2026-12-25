export const CORE_DATA_EPOCH_OFFSET = 978307200;

export function toCoreData(date: Date): number {
  return date.getTime() / 1000 - CORE_DATA_EPOCH_OFFSET;
}

export function fromCoreData(seconds: number): Date {
  return new Date((seconds + CORE_DATA_EPOCH_OFFSET) * 1000);
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

export function formatLocalIso(date: Date): string {
  const offsetMinutes = -date.getTimezoneOffset();
  const sign = offsetMinutes < 0 ? "-" : "+";
  const absolute = Math.abs(offsetMinutes);
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}` +
    `${sign}${pad(Math.floor(absolute / 60))}:${pad(absolute % 60)}`
  );
}

export function coreDataToLocalIso(seconds: number | null): string | undefined {
  return seconds === null ? undefined : formatLocalIso(fromCoreData(Math.floor(seconds)));
}

export function localDayRange(now: Date): { start: number; end: number } {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  return { start: toCoreData(start), end: toCoreData(end) };
}
