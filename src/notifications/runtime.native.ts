import AsyncStorage from '@react-native-async-storage/async-storage';
import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';
import * as Notifications from 'expo-notifications';
import { AndroidImportance, IosAuthorizationStatus } from 'expo-notifications';
import * as Network from 'expo-network';
import { AppState, Platform } from 'react-native';
import { createPrinterSession } from '../printer/session';
import type { PrinterProfile, PrinterStatus } from '../printer/types';
import { profileRepository } from '../storage/repository';
import { createNotificationMonitor, notificationFingerprint } from './monitor';
import { pollPrinter } from './poll';
import { reconcileBackgroundRegistration } from './registration';

const TASK_NAME = 'handylandy-printer-status';
const CHANNEL = 'printer-status';
let backgroundRun: AbortController | undefined;
let demoEnabled = false;
let registration: Promise<void> = Promise.resolve();

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldPlaySound: true,
    shouldSetBadge: false,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

async function permitted() {
  const permission = await Notifications.getPermissionsAsync();
  return permission.granted || permission.ios?.status === IosAuthorizationStatus.PROVISIONAL;
}

async function configureChannel() {
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync(CHANNEL, {
      name: 'Printer status',
      importance: AndroidImportance.DEFAULT,
    });
  }
}

const monitor = createNotificationMonitor({
  storage: AsyncStorage,
  repository: profileRepository,
  async isWifi() {
    const network = await Network.getNetworkStateAsync();
    return network.isConnected === true && network.type === Network.NetworkStateType.WIFI;
  },
  poll: (profile, signal) => pollPrinter(profile, profileRepository, createPrinterSession, signal),
  async deliver(profile, alert, identifier, signal) {
    if (!(await permitted())) throw new Error('Notifications are disabled in system settings.');
    await configureChannel();
    const saved = (await profileRepository.load()).find((item) => item.id === profile.id);
    if (
      demoEnabled ||
      signal?.aborted ||
      !saved ||
      notificationFingerprint(saved) !== notificationFingerprint(profile)
    ) {
      throw new Error('Printer alert settings changed.');
    }
    await Notifications.scheduleNotificationAsync({
      identifier,
      content: {
        title: `${profile.name} · ${alert.kind === 'completed' ? 'Print finished' : alert.kind === 'progress' ? 'Print progress' : 'Check printer'}`,
        body: alert.body,
        sound: 'default',
        data: { printerId: profile.id },
      },
      trigger: Platform.OS === 'android' ? { channelId: CHANNEL } : null,
    });
  },
});

if (!TaskManager.isTaskDefined(TASK_NAME)) {
  TaskManager.defineTask(TASK_NAME, async () => {
    if (demoEnabled || AppState.currentState === 'active')
      return BackgroundTask.BackgroundTaskResult.Success;
    backgroundRun?.abort();
    const run = new AbortController();
    backgroundRun = run;
    const deadline = setTimeout(() => run.abort(), 25_000);
    const expiration = BackgroundTask.addExpirationListener(() => run.abort());
    try {
      if (await permitted()) await monitor.checkInBackground(run.signal);
      await refreshBackgroundRegistration();
      return BackgroundTask.BackgroundTaskResult.Success;
    } catch {
      // The OS receives failure; no native error text or credentials enter notifications/logs.
      return BackgroundTask.BackgroundTaskResult.Failed;
    } finally {
      clearTimeout(deadline);
      expiration.remove();
      run.abort();
      if (backgroundRun === run) backgroundRun = undefined;
    }
  });
}

export function cancelBackgroundChecks() {
  backgroundRun?.abort();
}
export function setPrinterDemoEnabled(enabled: boolean) {
  demoEnabled = enabled;
  if (enabled) cancelBackgroundChecks();
}
export async function observePrinter(
  profile: PrinterProfile,
  status: PrinterStatus,
  signal?: AbortSignal,
) {
  if (demoEnabled || !profile.notifications?.enabled) return;
  const resumed = await monitor.observe(profile, status, signal);
  if (resumed) await refreshBackgroundRegistration();
}
export const getNotificationRecord = monitor.getRecord;
export const forgetPrinterNotifications = monitor.remove;
export const resumeBackgroundPolling = monitor.resume;

export async function requestNotificationPermission() {
  await configureChannel();
  await Notifications.requestPermissionsAsync({
    ios: { allowAlert: true, allowSound: true, allowBadge: false },
  });
  return permitted();
}

export async function notificationAvailability() {
  return {
    supported: true,
    permitted: await permitted(),
    backgroundAvailable:
      (await BackgroundTask.getStatusAsync()) === BackgroundTask.BackgroundTaskStatus.Available,
    registered: await TaskManager.isTaskRegisteredAsync(TASK_NAME),
  };
}

export function refreshBackgroundRegistration() {
  const operation = registration
    .catch(() => undefined)
    .then(async () => {
      if (demoEnabled) return;
      const profiles = await profileRepository.load();
      const intervals: number[] = [];
      for (const profile of profiles) {
        if (!profile.notifications?.enabled || profile.notifications.intervalMinutes === undefined)
          continue;
        const record = await monitor.getRecord(profile.id);
        if (record?.failedAttempts === 3 && record.fingerprint === notificationFingerprint(profile))
          continue;
        intervals.push(profile.notifications.intervalMinutes);
      }
      const wanted = intervals.length > 0 && (await permitted());
      if (demoEnabled) return;
      if (
        wanted &&
        (await BackgroundTask.getStatusAsync()) !== BackgroundTask.BackgroundTaskStatus.Available
      )
        return;
      await reconcileBackgroundRegistration(
        {
          isRegistered: () => TaskManager.isTaskRegisteredAsync(TASK_NAME),
          async getInterval() {
            const options = await TaskManager.getTaskOptionsAsync<{
              minimumInterval?: unknown;
            } | null>(TASK_NAME);
            return typeof options?.minimumInterval === 'number'
              ? options.minimumInterval
              : undefined;
          },
          register: (minimumInterval) =>
            BackgroundTask.registerTaskAsync(TASK_NAME, { minimumInterval }),
          unregister: () => BackgroundTask.unregisterTaskAsync(TASK_NAME),
        },
        wanted ? Math.min(...intervals) : undefined,
      );
    });
  registration = operation;
  return operation;
}
