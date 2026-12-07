import assert from 'node:assert/strict';
import test from 'node:test';
import { createPrinterController } from '../src/state/controller';
import type { PrinterProfile, PrinterSession, SessionSnapshot } from '../src/printer/types';
import type { ProfileRepository } from '../src/storage/profiles';

const one: PrinterProfile = {
  id: 'one',
  name: 'One',
  host: 'one.local',
  serial: 'SERIAL001',
  model: 'P1S',
  cameraProtocol: 'jpeg',
  trustSelfSigned: true,
};
const two: PrinterProfile = {
  ...one,
  id: 'two',
  name: 'Two',
  host: 'two.local',
  serial: 'SERIAL002',
};
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
async function flush() {
  await new Promise<void>((resolve) => setImmediate(resolve));
}
function harness() {
  let profiles = [one, two];
  const reads: { id: string; pending: ReturnType<typeof deferred<string | null>> }[] = [];
  const sessions: {
    starts: { profile: PrinterProfile; code: string }[];
    stopped: boolean;
    commands: unknown[];
    emit(next: SessionSnapshot): void;
  }[] = [];
  const repository: ProfileRepository = {
    async load() {
      return profiles;
    },
    async save(profile) {
      profiles = profiles.some((item) => item.id === profile.id)
        ? profiles.map((item) => (item.id === profile.id ? profile : item))
        : [...profiles, profile];
    },
    async remove(id) {
      profiles = profiles.filter((item) => item.id !== id);
    },
    getAccessCode(id) {
      const pending = deferred<string | null>();
      reads.push({ id, pending });
      return pending.promise;
    },
  };
  const controller = createPrinterController({
    repository,
    now: () => 1000,
    createSession() {
      const listeners = new Set<(next: SessionSnapshot) => void>();
      const session = {
        starts: [] as { profile: PrinterProfile; code: string }[],
        stopped: false,
        commands: [] as unknown[],
        emit(next: SessionSnapshot) {
          listeners.forEach((listener) => listener(next));
        },
      };
      sessions.push(session);
      const result: PrinterSession = {
        start(profile, code) {
          session.starts.push({ profile, code });
          session.emit({ connection: 'connected', status: { progress: 42 } });
        },
        stop() {
          session.stopped = true;
          session.emit({ connection: 'disconnected', status: {} });
        },
        async execute(command) {
          session.commands.push(command);
        },
        subscribe(listener) {
          listeners.add(listener);
          listener({ connection: 'disconnected', status: {} });
          return () => {
            listeners.delete(listener);
          };
        },
      };
      return result;
    },
  });
  return { controller, repository, reads, sessions };
}

test('loading chooses first saved printer and snapshots remain stable between events', async () => {
  const h = harness();
  await h.controller.start();
  const snapshot = h.controller.getSnapshot();
  assert.equal(snapshot.profile?.id, one.id);
  assert.equal(snapshot.loading, false);
  assert.equal(snapshot, h.controller.getSnapshot());
  assert.deepEqual(
    h.reads.map((read) => read.id),
    ['one'],
  );
  h.controller.dispose();
});

test('a stop confirmation cannot control a switched printer, replacement connection, or new job', async () => {
  const h = harness();
  await h.controller.start();
  h.reads[0].pending.resolve('secret');
  await flush();
  h.sessions[0].emit({
    connection: 'connected',
    status: { state: 'RUNNING', jobId: 'job-1', progress: 80, lastReportAt: 1000 },
  });
  const target = { profileId: one.id, epoch: h.controller.getSnapshot().controlEpoch };
  await h.controller.execute(target, { type: 'pause' });
  assert.equal(h.sessions[0].commands.length, 1);
  h.sessions[0].emit({
    connection: 'connected',
    status: { state: 'RUNNING', jobId: 'job-2', progress: 0, lastReportAt: 1000 },
  });
  await assert.rejects(h.controller.execute(target, { type: 'stop' }), /changed/i);
  const current = { profileId: one.id, epoch: h.controller.getSnapshot().controlEpoch };
  h.sessions[0].emit({ connection: 'reconnecting', status: {} });
  h.sessions[0].emit({
    connection: 'connected',
    status: { state: 'RUNNING', jobId: 'job-2', lastReportAt: 1000 },
  });
  await assert.rejects(h.controller.execute(current, { type: 'stop' }), /changed/i);
  const reconnected = { profileId: one.id, epoch: h.controller.getSnapshot().controlEpoch };
  h.controller.reconnect();
  await assert.rejects(h.controller.execute(reconnected, { type: 'stop' }), /changed/i);
  h.controller.select(two.id);
  await assert.rejects(h.controller.execute(target, { type: 'stop' }), /changed/i);
  assert.equal(h.sessions[0].commands.length, 1);
  h.controller.dispose();
});

test('switch clears old credentials and status atomically before exposing a new profile', async () => {
  const h = harness();
  await h.controller.start();
  h.reads[0].pending.resolve('old-secret');
  await flush();
  assert.equal(h.controller.getSnapshot().accessCode, 'old-secret');
  const observed: ReturnType<typeof h.controller.getSnapshot>[] = [];
  h.controller.subscribe(() => observed.push(h.controller.getSnapshot()));
  h.controller.select(two.id);
  assert.equal(h.sessions[0].stopped, true);
  assert.ok(observed.length);
  for (const state of observed)
    if (state.profile?.id === two.id) {
      assert.equal(state.accessCode, undefined);
      assert.deepEqual(state.snapshot.status, {});
    }
  h.sessions[0].emit({ connection: 'connected', status: { progress: 99 } });
  assert.equal(h.controller.getSnapshot().snapshot.status.progress, undefined);
  h.controller.dispose();
});

for (const action of ['switch', 'background', 'disconnect', 'dispose'] as const) {
  test(`late credential lookup after ${action} never opens an obsolete session`, async () => {
    const h = harness();
    await h.controller.start();
    if (action === 'switch') h.controller.select(two.id);
    if (action === 'background') h.controller.setForeground(false);
    if (action === 'disconnect') h.controller.disconnect();
    if (action === 'dispose') h.controller.dispose();
    h.reads[0].pending.resolve('old-secret');
    await flush();
    assert.equal(h.sessions.length, 0);
    assert.equal(h.controller.getSnapshot().accessCode, undefined);
    h.controller.dispose();
  });
}

test('foreground refreshes status and credentials; manual disconnect remains disabled', async () => {
  const h = harness();
  await h.controller.start();
  h.reads[0].pending.resolve('secret');
  await flush();
  h.controller.setForeground(false);
  assert.equal(h.sessions[0].stopped, true);
  assert.deepEqual(h.controller.getSnapshot().snapshot.status, {});
  h.controller.setForeground(true);
  assert.equal(h.reads.length, 2);
  h.reads[1].pending.resolve('fresh-secret');
  await flush();
  assert.equal(h.sessions[1].starts[0].code, 'fresh-secret');
  h.controller.disconnect();
  h.controller.setForeground(false);
  h.controller.setForeground(true);
  assert.equal(h.reads.length, 2);
  h.controller.dispose();
});

test('clock updates do not fabricate fresh printer reports', async () => {
  const h = harness();
  await h.controller.start();
  h.reads[0].pending.resolve('secret');
  await flush();
  h.sessions[0].emit({ connection: 'connected', status: { lastReportAt: 1000, progress: 42 } });
  h.controller.tick(2000);
  const snapshot = h.controller.getSnapshot();
  assert.equal(snapshot.now, 2000);
  assert.equal(snapshot.snapshot.status.lastReportAt, 1000);
  assert.equal(snapshot.snapshot.status.progress, 42);
  assert.equal(h.sessions[0].stopped, false);
  h.controller.dispose();
});

test('refresh replaces the connection and waits for a fresh printer report', async () => {
  const h = harness();
  await h.controller.start();
  h.reads[0].pending.resolve('secret');
  await flush();
  h.controller.reconnect();
  assert.equal(h.sessions[0].stopped, true);
  assert.equal(h.controller.getSnapshot().refreshing, true);
  assert.deepEqual(h.controller.getSnapshot().snapshot.status, {});
  h.reads[1].pending.resolve('fresh-secret');
  await flush();
  assert.equal(h.sessions[1].starts[0].code, 'fresh-secret');
  assert.equal(h.controller.getSnapshot().refreshing, true);
  h.sessions[0].emit({ connection: 'connected', status: { lastReportAt: 1000 } });
  assert.equal(h.controller.getSnapshot().refreshing, true);
  h.sessions[1].emit({ connection: 'connected', status: { lastReportAt: 1000, progress: 0 } });
  assert.equal(h.controller.getSnapshot().refreshing, false);
  assert.equal(h.controller.getSnapshot().snapshot.status.progress, 0);
  h.controller.dispose();
});

for (const interruption of [
  'retry',
  'credentials',
  'switch',
  'background',
  'disconnect',
  'dispose',
] as const) {
  test(`refresh indicator ends on ${interruption} and late events cannot revive it`, async () => {
    const h = harness();
    await h.controller.start();
    h.reads[0].pending.resolve('secret');
    await flush();
    h.controller.reconnect();
    assert.equal(h.controller.getSnapshot().refreshing, true);
    if (interruption === 'credentials') {
      h.reads[1].pending.reject(new Error('secure storage unavailable'));
    } else {
      h.reads[1].pending.resolve('secret');
      await flush();
      if (interruption === 'retry')
        h.sessions[1].emit({ connection: 'reconnecting', status: {}, error: 'unreachable' });
      if (interruption === 'switch') h.controller.select(two.id);
      if (interruption === 'background') h.controller.setForeground(false);
      if (interruption === 'disconnect') h.controller.disconnect();
      if (interruption === 'dispose') h.controller.dispose();
    }
    await flush();
    assert.equal(h.controller.getSnapshot().refreshing, false);
    h.sessions[0].emit({ connection: 'connected', status: { lastReportAt: 1000 } });
    assert.equal(h.controller.getSnapshot().refreshing, false);
    if (interruption === 'retry') {
      h.sessions[1].emit({ connection: 'connected', status: { lastReportAt: 1000 } });
      assert.equal(h.controller.getSnapshot().snapshot.connection, 'connected');
    }
    h.controller.dispose();
  });
}

test('save and removal failures preserve selected profile, credentials and readings', async () => {
  const h = harness();
  await h.controller.start();
  h.reads[0].pending.resolve('secret');
  await flush();
  const before = h.controller.getSnapshot();
  h.repository.save = async () => {
    throw new Error('password=secret');
  };
  await assert.rejects(
    h.controller.saveProfile({ ...one, name: 'Renamed' }, 'other'),
    (error: Error) => !error.message.includes('secret'),
  );
  assert.equal(h.controller.getSnapshot(), before);
  h.repository.remove = async () => {
    throw new Error('password=secret');
  };
  await assert.rejects(
    h.controller.removeProfile(one.id),
    (error: Error) => !error.message.includes('secret'),
  );
  assert.equal(h.controller.getSnapshot(), before);
  h.controller.dispose();
});

test('mutations serialize and publish saved profiles only after repository mutation succeeds', async () => {
  const h = harness();
  await h.controller.start();
  const pending = deferred<void>();
  const operations: string[] = [];
  h.repository.save = async () => {
    operations.push('save');
    await pending.promise;
  };
  h.repository.remove = async () => {
    operations.push('remove');
  };
  const saving = h.controller.saveProfile(one, 'secret');
  const removing = h.controller.removeProfile(two.id);
  await flush();
  assert.deepEqual(operations, ['save']);
  pending.resolve();
  await Promise.all([saving, removing]);
  assert.deepEqual(operations, ['save', 'remove']);
  h.controller.dispose();
});

test('load failure preserves saved state, retry preserves selection, and disposal blocks mutation commits', async () => {
  const h = harness();
  await h.controller.start();
  h.controller.select(two.id);
  const originalLoad = h.repository.load;
  h.repository.load = async () => {
    throw new Error('private storage value');
  };
  await h.controller.reload();
  assert.equal(h.controller.getSnapshot().profile?.id, two.id);
  assert.ok(h.controller.getSnapshot().loadError);
  assert.equal(h.controller.getSnapshot().loadError?.includes('private'), false);
  h.repository.load = originalLoad;
  await h.controller.reload();
  assert.equal(h.controller.getSnapshot().profile?.id, two.id);
  const pending = deferred<void>();
  h.repository.save = () => pending.promise;
  const saving = h.controller.saveProfile({ ...one, name: 'Changed' }, 'secret');
  await flush();
  h.controller.dispose();
  const disposed = h.controller.getSnapshot();
  pending.resolve();
  await saving;
  assert.equal(h.controller.getSnapshot(), disposed);
});

test('no saved printers leaves status empty and opens no session', async () => {
  const h = harness();
  h.repository.load = async () => [];
  await h.controller.start();
  h.controller.tick(2000);
  const snapshot = h.controller.getSnapshot();
  assert.equal(snapshot.loading, false);
  assert.equal(snapshot.profile, undefined);
  assert.deepEqual(snapshot.profiles, []);
  assert.deepEqual(snapshot.snapshot, { connection: 'disconnected', status: {} });
  assert.equal(h.reads.length, 0);
  assert.equal(h.sessions.length, 0);
  h.controller.dispose();
});

test('initial load failure stays disconnected until saved profiles can be loaded', async () => {
  const h = harness();
  const load = h.repository.load;
  h.repository.load = async () => {
    throw new Error('storage unavailable');
  };
  await h.controller.start();
  const snapshot = h.controller.getSnapshot();
  assert.equal(snapshot.loading, false);
  assert.ok(snapshot.loadError);
  assert.equal(snapshot.profile, undefined);
  assert.deepEqual(snapshot.profiles, []);
  assert.deepEqual(snapshot.snapshot, { connection: 'disconnected', status: {} });
  assert.equal(h.sessions.length, 0);
  h.repository.load = load;
  await h.controller.reload();
  assert.equal(h.controller.getSnapshot().loadError, undefined);
  assert.equal(h.controller.getSnapshot().profile?.id, one.id);
  h.controller.dispose();
});

test('successful save updates profiles and selection without a redundant storage reload', async () => {
  const h = harness();
  await h.controller.start();
  const three = { ...one, id: 'three', name: 'Three' };
  h.repository.load = async () => {
    throw new Error('reload unavailable');
  };
  await h.controller.saveProfile(three, 'secret');
  let snapshot = h.controller.getSnapshot();
  assert.deepEqual(
    snapshot.profiles.map((profile) => profile.id),
    ['one', 'two', 'three'],
  );
  assert.equal(snapshot.profile?.id, 'three');
  await h.controller.saveProfile({ ...three, name: 'Renamed' }, 'secret');
  snapshot = h.controller.getSnapshot();
  assert.equal(snapshot.profiles.length, 3);
  assert.equal(snapshot.profile?.name, 'Renamed');
  h.controller.dispose();
});

test('saving notification settings preserves selection and a manual disconnect', async () => {
  const h = harness();
  await h.controller.start();
  h.controller.disconnect();
  const notifications = { enabled: true, completed: true, issues: true, intervalMinutes: 60 };
  await h.controller.saveProfile({ ...two, notifications }, 'secret', { select: false });
  const snapshot = h.controller.getSnapshot();
  assert.equal(snapshot.profile?.id, one.id);
  assert.equal(snapshot.enabled, false);
  assert.deepEqual(
    snapshot.profiles.find((profile) => profile.id === two.id)?.notifications,
    notifications,
  );
  h.controller.dispose();
});

test('successful removal stops the deleted active printer without a redundant storage reload', async () => {
  const h = harness();
  await h.controller.start();
  h.reads[0].pending.resolve('secret');
  await flush();
  h.repository.load = async () => {
    throw new Error('reload unavailable');
  };
  await h.controller.removeProfile(one.id);
  assert.equal(h.sessions[0].stopped, true);
  const snapshot = h.controller.getSnapshot();
  assert.deepEqual(
    snapshot.profiles.map((profile) => profile.id),
    ['two'],
  );
  assert.equal(snapshot.profile?.id, 'two');
  assert.equal(snapshot.accessCode, undefined);
  assert.deepEqual(snapshot.snapshot.status, {});
  await h.controller.removeProfile(two.id);
  assert.equal(h.controller.getSnapshot().profile, undefined);
  assert.equal(h.controller.getSnapshot().profiles.length, 0);
  h.controller.dispose();
});
