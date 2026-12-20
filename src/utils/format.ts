import { activePrint } from '../printer/commands';
import type { PrinterStatus } from '../printer/types';

export function formatTemperature(value?: number): string {
  return value === undefined || !Number.isFinite(value) ? '—' : `${Math.round(value)}°`;
}

export function formatDuration(minutes?: number): string {
  if (minutes === undefined || !Number.isFinite(minutes)) return '—';
  const value = Math.max(0, Math.round(minutes));
  return value < 60 ? `${value} min` : `${Math.floor(value / 60)}h ${value % 60}m`;
}

export function isStatusStale(lastReportAt: number | undefined, now: number): boolean {
  return lastReportAt === undefined || now - lastReportAt >= 30_000;
}

export function formatPrintState(state?: string): string {
  switch (state) {
    case 'RUNNING':
      return 'Printing';
    case 'PAUSE':
      return 'Paused';
    case 'PREPARE':
      return 'Preparing';
    case 'FINISH':
      return 'Completed';
    default: {
      const label = state?.replaceAll('_', ' ').toLowerCase();
      return label ? label.charAt(0).toUpperCase() + label.slice(1) : 'No print status';
    }
  }
}

export function formatCompletionTime(status: PrinterStatus, now: number): string | undefined {
  const { state, lastReportAt, remainingMinutes, remainingMinutesReportedAt } = status;
  if (
    !activePrint(state) ||
    state === 'PAUSE' ||
    isStatusStale(lastReportAt, now) ||
    remainingMinutes === undefined ||
    remainingMinutes <= 0 ||
    remainingMinutesReportedAt === undefined
  )
    return undefined;

  const completionAt = remainingMinutesReportedAt + remainingMinutes * 60_000;
  if (completionAt <= now) return undefined;

  const completion = new Date(completionAt);
  const laterDate = completion.toDateString() !== new Date(now).toDateString();
  return completion.toLocaleString(undefined, {
    month: laterDate ? 'short' : undefined,
    day: laterDate ? 'numeric' : undefined,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
}
