import assert from 'node:assert/strict';
import test from 'node:test';
import { createNotificationMonitor } from '../src/notifications/monitor';
import { pollPrinter } from '../src/notifications/poll';
import type { PrinterProfile, PrinterSession, PrinterStatus } from '../src/printer/types';

const profile: PrinterProfile = {
  id: 'one',
  name: 'Printer',
  host: 'printer.local',
  serial: 'SERIAL001',
  model: 'A1',
  cameraProtocol: 'jpeg',
  trustSelfSigned: true,
  notifications: { enabled: true, completed: true, issues: true, intervalMinutes: 60 },
};

function harness() {
  const values = new Map<string, string>();
  let profiles = [profile];
  let clock = 1000;
  let wifi = true;
  let polls = 0;
  let failure = false;
  let status: PrinterStatus = { state: 'RUNNING', progress: 50, lastReportAt: clock };
  const alerts: string[] = [];
  const monitor = createNotificationMonitor({
    storage: {
      async getItem(key) {
        return values.get(key) ?? null;
      },
      async setItem(key, value) {
        values.set(key, value);
      },
      async removeItem(key) {
        values.delete(key);
      },
    },
    repository: {
      async load() {
        return profiles;
      },
      async save() {},
      async remove() {},
      async getAccessCode() {
        return 'secret';
      },
    },
    now: () => clock,
    async isWifi() {
      return wifi;
    },
    async poll() {
      polls++;
      if (failure) throw new Error('secret');
      return { ...status, lastReportAt: clock };
    },
    async deliver(_profile, alert) {
      alerts.push(alert.kind);
    },
  });
  return {
    monitor,
    alerts,
    values,
    get polls() {
      return polls;
    },
    setWifi(value: boolean) {
      wifi = value;
    },
    setFailure(value: boolean) {
      failure = value;
    },
    setProfiles(value: PrinterProfile[]) {
      profiles = value;
    },
    setStatus(value: PrinterStatus) {
      status = value;
    },
    advance() {
      clock += 60 * 60 * 1000;
    },
  };
}

test('background checks require Wi-Fi and respect the configured minimum interval', async () => {
  const h = harness();
  h.setWifi(false);
  await h.monitor.checkInBackground(new AbortController().signal);
  assert.equal(h.polls, 0);
  h.setWifi(true);
  await h.monitor.checkInBackground(new AbortController().signal);
  assert.equal(h.polls, 1);
  await h.monitor.checkInBackground(new AbortController().signal);
  assert.equal(h.polls, 1);
  h.advance();
  h.setStatus({ state: 'FINISH', progress: 100 });
  await h.monitor.checkInBackground(new AbortController().signal);
  assert.deepEqual(h.alerts, ['completed']);
});

test('three failed attempts pause a printer until explicitly resumed or a foreground report succeeds', async () => {
  const h = harness();
  h.setFailure(true);
  await h.monitor.checkInBackground(new AbortController().signal);
  assert.equal(h.polls, 3);
  assert.equal((await h.monitor.getRecord(profile.id))?.failedAttempts, 3);
  h.advance();
  await h.monitor.checkInBackground(new AbortController().signal);
  assert.equal(h.polls, 3);
  assert.deepEqual(
    h.alerts,
    [],
    'unreachable on another network is not reported as a printer fault',
  );
  h.setFailure(false);
  await h.monitor.observe(profile, { state: 'RUNNING', progress: 50, lastReportAt: 3_601_000 });
  assert.equal((await h.monitor.getRecord(profile.id))?.failedAttempts, 0);
  await h.monitor.resume(profile.id);
  await h.monitor.checkInBackground(new AbortController().signal);
  assert.equal(h.polls, 4);
});

test('disabled, removed, stale, and cancelled observations cannot produce alerts', async () => {
  const h = harness();
  await h.monitor.observe(profile, { state: 'RUNNING', lastReportAt: 1000 });
  await h.monitor.observe(profile, { state: 'FINISH', lastReportAt: -100_000 });
  assert.deepEqual(h.alerts, []);
  h.setProfiles([{ ...profile, notifications: { ...profile.notifications!, enabled: false } }]);
  await h.monitor.observe(profile, { state: 'FINISH', lastReportAt: 1000 });
  h.setProfiles([]);
  await h.monitor.observe(profile, { state: 'FINISH', lastReportAt: 1000 });
  const aborted = new AbortController();
  aborted.abort();
  await h.monitor.checkInBackground(aborted.signal);
  assert.equal(h.polls, 0);
  assert.deepEqual(h.alerts, []);
});

test('poll cancellation closes its session and late credentials never open a socket', async () => {
  let resolve!: (value: string) => void;
  let created = 0;
  const signal = new AbortController();
  const polling = pollPrinter(
    profile,
    {
      getAccessCode: () =>
        new Promise<string>((done) => {
          resolve = done;
        }),
    },
    () => {
      created++;
      throw new Error('unexpected session');
    },
    signal.signal,
    1000,
  );
  signal.abort();
  await assert.rejects(polling);
  resolve('secret');
  await new Promise<void>((done) => setImmediate(done));
  assert.equal(created, 0);
});

test('poll failures stop sessions instead of leaving reconnect timers running', async () => {
  let stopped = false;
  let listener: Parameters<PrinterSession['subscribe']>[0] | undefined;
  await assert.rejects(
    pollPrinter(
      profile,
      {
        async getAccessCode() {
          return 'secret';
        },
      },
      () => ({
        async execute() {
          throw new Error('background polling cannot issue controls');
        },
        subscribe(next) {
          listener = next;
          return () => {
            listener = undefined;
          };
        },
        start() {
          listener?.({ connection: 'reconnecting', status: {}, error: 'unreachable' });
        },
        stop() {
          stopped = true;
        },
      }),
      new AbortController().signal,
      1000,
    ),
  );
  assert.equal(stopped, true);
  assert.equal(listener, undefined);
});

test('a successfully scheduled alert stays deduplicated if a newer report cancels its observation', async () => {
  const values = new Map<string, string>();
  let release!: () => void;
  let delivering!: () => void;
  const delivered = new Promise<void>((done) => {
    delivering = done;
  });
  let count = 0;
  const monitor = createNotificationMonitor({
    storage: {
      async getItem(key) {
        return values.get(key) ?? null;
      },
      async setItem(key, value) {
        values.set(key, value);
      },
      async removeItem(key) {
        values.delete(key);
      },
    },
    repository: {
      async load() {
        return [profile];
      },
      async save() {},
      async remove() {},
      async getAccessCode() {
        return 'secret';
      },
    },
    now: () => 1000,
    async isWifi() {
      return true;
    },
    async poll() {
      throw new Error('unused');
    },
    async deliver() {
      count++;
      delivering();
      await new Promise<void>((done) => {
        release = done;
      });
    },
  });
  await monitor.observe(profile, { state: 'RUNNING', lastReportAt: 1000 });
  const cancel = new AbortController();
  const observing = monitor.observe(
    profile,
    { state: 'FINISH', lastReportAt: 1000 },
    cancel.signal,
  );
  await delivered;
  cancel.abort();
  release();
  await observing;
  await monitor.observe(profile, { state: 'FINISH', lastReportAt: 1000 });
  assert.equal(count, 1);
});
