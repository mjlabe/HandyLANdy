import type { PrinterProfile, PrinterStatus } from '../printer/types';
import type { NotificationRecord } from './monitor';

export function cancelBackgroundChecks() {}
export function setPrinterDemoEnabled(_enabled: boolean) {}
export async function observePrinter(
  _profile: PrinterProfile,
  _status: PrinterStatus,
  _signal?: AbortSignal,
) {}
export async function getNotificationRecord(_id: string): Promise<NotificationRecord | undefined> {
  return undefined;
}
export async function forgetPrinterNotifications(_id: string) {}
export async function resumeBackgroundPolling(_id: string) {}
export async function requestNotificationPermission() {
  return false;
}
export async function notificationAvailability() {
  return { supported: false, permitted: false, backgroundAvailable: false, registered: false };
}
export async function refreshBackgroundRegistration() {}
