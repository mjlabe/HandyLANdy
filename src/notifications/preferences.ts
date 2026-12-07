import type { NotificationPreferences } from '../printer/types';

export const defaultNotificationPreferences: NotificationPreferences = {
  enabled: false,
  completed: true,
  issues: true,
  intervalMinutes: 60,
};

export function notificationPreferences(value: unknown): NotificationPreferences {
  if (!value || typeof value !== 'object') throw new Error('Invalid notification settings.');
  const item = value as Record<string, unknown>;
  if (
    typeof item.enabled !== 'boolean' ||
    typeof item.completed !== 'boolean' ||
    typeof item.issues !== 'boolean' ||
    (item.intervalMinutes !== undefined &&
      (typeof item.intervalMinutes !== 'number' ||
        !Number.isInteger(item.intervalMinutes) ||
        item.intervalMinutes < 5 ||
        item.intervalMinutes > 60)) ||
    (item.progressPercent !== undefined &&
      (typeof item.progressPercent !== 'number' ||
        !Number.isInteger(item.progressPercent) ||
        item.progressPercent < 1 ||
        item.progressPercent > 99))
  ) {
    throw new Error('Invalid notification settings.');
  }
  return {
    enabled: item.enabled,
    completed: item.completed,
    issues: item.issues,
    ...(item.intervalMinutes === undefined
      ? {}
      : { intervalMinutes: item.intervalMinutes as number }),
    ...(item.progressPercent === undefined
      ? {}
      : { progressPercent: item.progressPercent as number }),
  };
}
