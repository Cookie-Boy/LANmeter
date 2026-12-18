import type { StoredMeasurement } from './model.ts';
export const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
export function bytes(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return 'Нет данных';
  if (value === 0) return '0 Б';
  const units = ['Б', 'КиБ', 'МиБ', 'ГиБ', 'ТиБ', 'ПиБ'];
  const power = Math.min(Math.floor(Math.log(value) / Math.log(1024)), units.length - 1);
  return `${new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 }).format(value / 1024 ** power)} ${units[power]}`;
}
export function percent(value: number | null | undefined): string {
  return value == null || !Number.isFinite(value) ? 'Нет данных' : `${new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 }).format(value)} %`;
}
export function dateTime(value: string | null | undefined, short = false): string {
  if (value == null || !Number.isFinite(Date.parse(value))) return 'Нет данных';
  return new Intl.DateTimeFormat('ru-RU', short ? { hour: '2-digit', minute: '2-digit', second: '2-digit' } :
    { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date(value));
}
export function availableRatio(available: number | null | undefined, total: number | null | undefined) {
  return available == null || total == null || total <= 0 ? null : available / total * 100;
}
export interface Point { at: number; value: number | null }
export function series(items: StoredMeasurement[], metric: 'cpu' | 'ram'): Point[] {
  return items.map(item => ({ at: Date.parse(item.receivedAt), value: metric === 'cpu' ? item.measurement.cpu.usagePercent :
    item.measurement.memory.availableBytes === null ? null : item.measurement.memory.availableBytes / 1024 ** 3 }));
}
export function segments(points: Point[], gapMs: number): Point[][] {
  const result: Point[][] = []; let current: Point[] = [];
  for (const point of points) {
    if (point.value === null || (current.length && point.at - current[current.length - 1].at > gapMs)) {
      if (current.length) result.push(current); current = [];
    }
    if (point.value !== null) current.push(point);
  }
  if (current.length) result.push(current);
  return result;
}

// Anchor the history window to server time, then advance by browser monotonic elapsed time.
export function serverNow(evaluatedAt: string, confirmedMonotonic: number, monotonicNow: number): number {
  return Date.parse(evaluatedAt) + Math.max(0, monotonicNow - confirmedMonotonic);
}
