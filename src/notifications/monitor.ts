import type { PrinterProfile, PrinterStatus } from '../printer/types';
import type { KeyValueStore, ProfileRepository } from '../storage/profiles';
import { evaluateNotifications, type NotificationCheckpoint, type PrinterAlert } from './model';

export interface NotificationRecord {
  fingerprint: string;
  checkpoint?: NotificationCheckpoint;
  failedAttempts: number;
  lastAttemptAt?: number;
  lastSuccessAt?: number;
}

interface MonitorDependencies {
  storage: KeyValueStore;
  repository: ProfileRepository;
  now?: () => number;
  isWifi(): Promise<boolean>;
  poll(profile: PrinterProfile, signal: AbortSignal): Promise<PrinterStatus>;
  deliver(
    profile: PrinterProfile,
    alert: PrinterAlert,
    identifier: string,
    signal?: AbortSignal,
  ): Promise<void>;
}

export const notificationFingerprint = (profile: PrinterProfile) =>
  JSON.stringify([profile.host, profile.serial, profile.model, profile.notifications]);
const fingerprint = notificationFingerprint;
const key = (id: string) => `handylandy.notifications.v1.${encodeURIComponent(id)}`;

export function createNotificationMonitor(dependencies: MonitorDependencies) {
  const { storage, repository } = dependencies;
  const now = dependencies.now ?? Date.now;
  let pending: Promise<unknown> = Promise.resolve();
  function serialized<T>(operation: () => Promise<T>): Promise<T> {
    const result = pending.then(operation);
    pending = result.catch(() => undefined);
    return result;
  }
  async function read(id: string): Promise<NotificationRecord | undefined> {
    const raw = await storage.getItem(key(id));
    if (!raw) return undefined;
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object')
      throw new Error('Saved alert state could not be read.');
    const record = value as NotificationRecord;
    if (
      typeof record.fingerprint !== 'string' ||
      !Number.isInteger(record.failedAttempts) ||
      record.failedAttempts < 0 ||
      record.failedAttempts > 3 ||
      (record.lastAttemptAt !== undefined && !Number.isFinite(record.lastAttemptAt)) ||
      (record.lastSuccessAt !== undefined && !Number.isFinite(record.lastSuccessAt))
    ) {
      throw new Error('Saved alert state could not be read.');
    }
    const checkpoint = record.checkpoint;
    if (
      checkpoint &&
      (typeof checkpoint.identity !== 'string' ||
        typeof checkpoint.state !== 'string' ||
        !Number.isInteger(checkpoint.cycle) ||
        typeof checkpoint.completed !== 'boolean' ||
        typeof checkpoint.progressed !== 'boolean' ||
        typeof checkpoint.issue !== 'string' ||
        (checkpoint.progress !== undefined && !Number.isFinite(checkpoint.progress)))
    ) {
      throw new Error('Saved alert state could not be read.');
    }
    return record;
  }
  async function current(profile: PrinterProfile) {
    const saved = (await repository.load()).find((item) => item.id === profile.id);
    return saved?.notifications?.enabled && fingerprint(saved) === fingerprint(profile);
  }
  async function recordFor(profile: PrinterProfile) {
    const previous = await read(profile.id);
    return previous?.fingerprint === fingerprint(profile)
      ? previous
      : {
          fingerprint: fingerprint(profile),
          failedAttempts: 0,
        };
  }
  const observe = (profile: PrinterProfile, status: PrinterStatus, signal?: AbortSignal) =>
    serialized(async () => {
      if (
        signal?.aborted ||
        !profile.notifications?.enabled ||
        !status.state ||
        status.lastReportAt === undefined ||
        now() - status.lastReportAt > 30_000 ||
        !(await current(profile))
      )
        return false;
      const previous = await recordFor(profile);
      const { checkpoint, alert } = evaluateNotifications(
        previous.checkpoint,
        status,
        profile.notifications,
      );
      if (signal?.aborted) return false;
      if (alert) {
        try {
          await dependencies.deliver(
            profile,
            alert,
            `printer-${encodeURIComponent(profile.id)}-${checkpoint.cycle}-${alert.kind}`,
            signal,
          );
        } catch (error) {
          if (signal?.aborted) return false;
          throw error;
        }
      }
      if ((!alert && signal?.aborted) || !(await current(profile))) return false;
      const next: NotificationRecord = {
        ...previous,
        checkpoint,
        failedAttempts: 0,
        lastSuccessAt: status.lastReportAt,
      };
      if (
        previous.failedAttempts !== 0 ||
        JSON.stringify(checkpoint) !== JSON.stringify(previous.checkpoint) ||
        previous.lastSuccessAt === undefined ||
        status.lastReportAt - previous.lastSuccessAt >= 60_000
      ) {
        await storage.setItem(key(profile.id), JSON.stringify(next));
      }
      return previous.failedAttempts === 3;
    });
  return {
    observe,
    getRecord: (id: string) => serialized(() => read(id)),
    resume: (id: string) =>
      serialized(async () => {
        const record = await read(id);
        if (record)
          await storage.setItem(
            key(id),
            JSON.stringify({ ...record, failedAttempts: 0, lastAttemptAt: undefined }),
          );
      }),
    remove: (id: string) => serialized(() => storage.removeItem(key(id))),
    async checkInBackground(signal: AbortSignal) {
      if (signal.aborted || !(await dependencies.isWifi())) return;
      const started = now();
      const profiles = (await repository.load()).filter(
        (profile) =>
          profile.notifications?.enabled && profile.notifications.intervalMinutes !== undefined,
      );
      const records = await Promise.all(
        profiles.map(async (profile) => ({
          profile,
          record: await serialized(() => recordFor(profile)),
        })),
      );
      records.sort((a, b) => (a.record.lastAttemptAt ?? 0) - (b.record.lastAttemptAt ?? 0));
      for (const { profile, record } of records) {
        if (signal.aborted || now() - started >= 25_000) break;
        if (
          record.failedAttempts >= 3 ||
          (record.lastAttemptAt !== undefined &&
            now() - record.lastAttemptAt < profile.notifications!.intervalMinutes! * 60_000)
        )
          continue;
        for (let attempt = record.failedAttempts; attempt < 3; attempt++) {
          if (
            signal.aborted ||
            now() - started >= 20_000 ||
            !(await dependencies.isWifi()) ||
            !(await current(profile))
          )
            break;
          await serialized(async () => {
            const next = await recordFor(profile);
            await storage.setItem(
              key(profile.id),
              JSON.stringify({ ...next, lastAttemptAt: now() }),
            );
          });
          let status: PrinterStatus;
          try {
            status = await dependencies.poll(profile, signal);
          } catch {
            if (signal.aborted || !(await dependencies.isWifi()) || !(await current(profile)))
              break;
            await serialized(async () => {
              const next = await recordFor(profile);
              await storage.setItem(
                key(profile.id),
                JSON.stringify({ ...next, failedAttempts: Math.min(3, next.failedAttempts + 1) }),
              );
            });
            continue;
          }
          await observe(profile, status, signal);
          break;
        }
      }
    },
  };
}
