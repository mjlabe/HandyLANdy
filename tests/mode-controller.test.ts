import assert from 'node:assert/strict';
import test from 'node:test';
import { createModeController } from '../src/state/mode-controller';
import { createPrinterController } from '../src/state/controller';
import type { PrinterProfile, PrinterSession, SessionSnapshot } from '../src/printer/types';

const profile: PrinterProfile = {
  id: 'saved-printer',
  name: 'Saved printer',
  host: 'printer.local',
  serial: 'SYNTHETIC001',
  model: 'P1S',
  cameraProtocol: 'jpeg',
  trustSelfSigned: false,
};
const second = { ...profile, id: 'second', name: 'Second printer' };
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

function harness(initialDemo = false, initialForeground = true) {
  const reads: ((code: string) => void)[] = [];
  const sessions: { stopped: boolean; commands: number; emit(value: SessionSnapshot): void }[] = [];
  const modes: boolean[] = [];
  let creations = 0;
  let loads = 0;
  let mutations = 0;
  const controller = createModeController({
    initialDemo,
    initialForeground,
    onModeChange: (demo) => modes.push(demo),
    createLiveController() {
      creations++;
      return createPrinterController({
        initialForeground,
        repository: {
          async load() {
            loads++;
            return [profile, second];
          },
          getAccessCode() {
            return new Promise<string>((resolve) => reads.push(resolve));
          },
          async save() {
            mutations++;
          },
          async remove() {
            mutations++;
          },
        },
        createSession() {
          const listeners = new Set<(value: SessionSnapshot) => void>();
          const record = {
            stopped: false,
            commands: 0,
            emit(value: SessionSnapshot) {
              listeners.forEach((listener) => listener(value));
            },
          };
          sessions.push(record);
          const session: PrinterSession = {
            start() {
              record.emit({ connection: 'connected', status: { progress: 9 } });
            },
            stop() {
              record.stopped = true;
            },
            async execute() {
              record.commands++;
            },
            subscribe(listener) {
              listeners.add(listener);
              return () => listeners.delete(listener);
            },
          };
          return session;
        },
      });
    },
  });
  return {
    controller,
    reads,
    sessions,
    modes,
    counts: () => ({ creations, loads, mutations }),
  };
}

test('demo starts without a live controller, saved data, credentials, or real sessions', async (t) => {
  const h = harness(true);
  t.after(() => h.controller.dispose());
  await h.controller.start();
  await flush();
  const state = h.controller.getSnapshot();
  assert.ok(state.demo);
  assert.match(state.profile!.name, /simulated/i);
  assert.equal(state.accessCode, undefined);
  assert.deepEqual(h.counts(), { creations: 0, loads: 0, mutations: 0 });
  assert.equal(h.reads.length, 0);
  assert.equal(h.sessions.length, 0);
  await assert.rejects(state.saveProfile(profile, 'synthetic'), /demo/i);
  await assert.rejects(state.removeProfile(profile.id), /demo/i);
  assert.deepEqual(h.counts(), { creations: 0, loads: 0, mutations: 0 });
});

test('entering demo cancels late live credentials and clears all saved readings', async (t) => {
  const h = harness();
  t.after(() => h.controller.dispose());
  await h.controller.start();
  h.controller.getSnapshot().setDemoEnabled(true);
  h.reads[0]('synthetic');
  await flush();
  const state = h.controller.getSnapshot();
  assert.ok(state.demo);
  assert.equal(state.accessCode, undefined);
  assert.equal(state.snapshot.status.progress, undefined);
  assert.equal(h.sessions.length, 0);
  assert.equal(h.reads.length, 1);
  assert.deepEqual(h.modes, [false, true]);
});

test('mode switches stop old sessions and restore saved selection and manual disconnect', async (t) => {
  const h = harness();
  t.after(() => h.controller.dispose());
  await h.controller.start();
  h.controller.getSnapshot().select(second.id);
  h.reads[1]('synthetic');
  await flush();
  const previous = h.controller.getSnapshot();
  assert.equal(previous.snapshot.status.progress, 9);
  h.controller.getSnapshot().setDemoEnabled(true);
  assert.equal(h.sessions[0].stopped, true);
  assert.equal(h.controller.getSnapshot().accessCode, undefined);
  h.sessions[0].emit({ connection: 'connected', status: { progress: 99 } });
  assert.notEqual(h.controller.getSnapshot().snapshot.status.progress, 99);
  const target = { profileId: second.id, epoch: previous.controlEpoch };
  await assert.rejects(
    previous.execute(target, { type: 'pause' }),
    /changed|cancelled|disconnect/i,
  );
  h.controller.getSnapshot().setDemoEnabled(false);
  await flush();
  let state = h.controller.getSnapshot();
  assert.equal(state.demo, undefined);
  assert.equal(state.profile?.id, second.id);
  assert.equal(state.snapshot.status.progress, undefined);
  assert.equal(state.accessCode, undefined);
  assert.equal(h.counts().creations, 1);
  await assert.rejects(previous.execute(target, { type: 'pause' }), /changed/i);
  assert.equal(h.sessions[0].commands, 0);
  state.disconnect();
  state.setDemoEnabled(true);
  h.controller.getSnapshot().setDemoEnabled(false);
  await flush();
  state = h.controller.getSnapshot();
  assert.equal(state.profile?.id, second.id);
  assert.equal(state.enabled, false);
  assert.equal(state.snapshot.connection, 'disconnected');
  assert.equal(h.counts().mutations, 0);
});

test('exiting demo cancels simulated confirmations and cannot command the saved printer', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = harness(true);
  t.after(() => h.controller.dispose());
  await h.controller.start();
  await flush();
  t.mock.timers.tick(0);
  t.mock.timers.tick(100);
  const demo = h.controller.getSnapshot();
  assert.equal(demo.snapshot.status.state, 'RUNNING');
  const pending = assert.rejects(
    demo.execute({ profileId: demo.profile!.id, epoch: demo.controlEpoch }, { type: 'pause' }),
    /changed|cancelled/i,
  );
  demo.setDemoEnabled(false);
  await flush();
  h.reads[0]('synthetic');
  await flush();
  t.mock.timers.tick(2000);
  await pending;
  assert.equal(h.controller.getSnapshot().profile?.id, profile.id);
  assert.equal(h.controller.getSnapshot().snapshot.status.progress, 9);
  assert.equal(h.sessions[0].commands, 0);
  await assert.rejects(
    demo.execute({ profileId: demo.profile!.id, epoch: demo.controlEpoch }, { type: 'stop' }),
    /changed|cancelled|disconnect/i,
  );
  assert.equal(h.sessions[0].commands, 0);
});

test('switching modes in background keeps both transports stopped until foreground', async (t) => {
  const h = harness(false, false);
  t.after(() => h.controller.dispose());
  await h.controller.start();
  h.controller.getSnapshot().setDemoEnabled(true);
  await flush();
  assert.ok(h.controller.getSnapshot().demo);
  assert.equal(h.controller.getSnapshot().snapshot.connection, 'disconnected');
  h.controller.getSnapshot().setDemoEnabled(false);
  await flush();
  assert.equal(h.reads.length, 0);
  assert.equal(h.sessions.length, 0);
  h.controller.setForeground(true);
  assert.equal(h.reads.length, 1);
});

test('disposed mode controls cannot restart either controller', async () => {
  const h = harness();
  await h.controller.start();
  const state = h.controller.getSnapshot();
  h.controller.dispose();
  state.setDemoEnabled(true);
  h.reads[0]('synthetic');
  await flush();
  assert.equal(h.controller.getSnapshot().demo, undefined);
  assert.equal(h.sessions.length, 0);
  assert.deepEqual(h.modes, [false]);
});
