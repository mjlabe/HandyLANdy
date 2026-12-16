import assert from 'node:assert/strict';
import test from 'node:test';
import { createDemoController } from '../src/printer/demo';

function harness() {
  let clock = 1000;
  let nextId = 0;
  const timers = new Map<number, { at: number; callback(): void }>();
  const controller = createDemoController({
    now: () => clock,
    setTimer(callback, delay) {
      const id = ++nextId;
      timers.set(id, { at: clock + delay, callback });
      return id;
    },
    clearTimer(id) {
      timers.delete(id as number);
    },
  });
  function advance(delay: number) {
    const until = clock + delay;
    while (true) {
      const next = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > until) break;
      clock = next[1].at;
      timers.delete(next[0]);
      next[1].callback();
    }
    clock = until;
    controller.tick(clock);
  }
  async function start() {
    await controller.start();
    await new Promise<void>((resolve) => setImmediate(resolve));
    advance(100);
  }
  function execute(command: Parameters<typeof controller.execute>[1]) {
    const state = controller.getSnapshot();
    return controller.execute({ profileId: state.profile!.id, epoch: state.controlEpoch }, command);
  }
  return { controller, advance, start, execute, timers };
}

test('demo loads labeled synthetic readings without exposing camera credentials or saving profiles', async () => {
  const h = harness();
  await h.start();
  const state = h.controller.getSnapshot();
  assert.match(state.profile!.name, /simulated/i);
  assert.equal(state.snapshot.connection, 'connected');
  assert.equal(state.snapshot.status.state, 'RUNNING');
  assert.equal(state.snapshot.status.progress, 42);
  assert.equal(state.snapshot.status.partFan, 60);
  assert.equal(state.snapshot.status.auxiliaryFan, 0);
  assert.equal(state.snapshot.status.chamberFan, 80);
  assert.equal(state.snapshot.status.chamberTemperature, 35);
  const units = state.snapshot.status.ams!;
  assert.equal(units.length, 1);
  assert.equal(units[0].humidity, 3);
  assert.equal(units[0].temperature, 28);
  assert.equal(units[0].trays.length, 4);
  assert.deepEqual(units[0].trays[0], {
    id: '0',
    material: 'PLA',
    color: '#00AE42',
    remaining: 85,
  });
  assert.equal(units[0].trays[2].material, 'PETG');
  assert.equal(state.accessCode, undefined);
  await assert.rejects(h.controller.saveProfile(state.profile!, 'test-only'), /demo/i);
  await assert.rejects(h.controller.removeProfile(state.profile!.id), /demo/i);
  await assert.rejects(state.saveProfile(state.profile!, 'test-only'), /demo/i);
  await assert.rejects(state.removeProfile(state.profile!.id), /demo/i);
  assert.equal(h.controller.getSnapshot().profiles.length, 1);
  h.controller.dispose();
  assert.equal(h.timers.size, 0);
});

test('demo pause and light commands wait two seconds for reports through the real session', async () => {
  const h = harness();
  await h.start();
  let settled = false;
  const pause = h.execute({ type: 'pause' }).then(() => {
    settled = true;
  });
  h.advance(1999);
  await Promise.resolve();
  assert.equal(settled, false);
  assert.equal(h.controller.getSnapshot().snapshot.status.state, 'RUNNING');
  h.advance(1);
  await pause;
  assert.equal(h.controller.getSnapshot().snapshot.status.state, 'PAUSE');
  const light = h.execute({ type: 'light', on: false });
  h.advance(2000);
  await light;
  assert.equal(h.controller.getSnapshot().snapshot.status.lightOn, false);
  h.controller.dispose();
});

test('demo can time out, keep synthetic reports fresh, and recover with confirmation', async () => {
  const h = harness();
  await h.start();
  h.controller.getSnapshot().demo!.setCommandOutcome('timeout');
  const pending = assert.rejects(h.execute({ type: 'pause' }), /No confirming status/);
  h.advance(12000);
  await pending;
  assert.equal(h.controller.getSnapshot().snapshot.status.state, 'RUNNING');
  assert.ok(h.controller.getSnapshot().snapshot.status.lastReportAt! >= 11000);
  h.controller.getSnapshot().demo!.setCommandOutcome('confirm');
  const retry = h.execute({ type: 'pause' });
  h.advance(2000);
  await retry;
  assert.equal(h.controller.getSnapshot().snapshot.status.state, 'PAUSE');
  h.controller.dispose();
});

for (const action of ['background', 'reconnect', 'dispose'] as const) {
  test(`demo cancels obsolete confirmations on ${action}`, async () => {
    const h = harness();
    await h.start();
    const pending = assert.rejects(h.execute({ type: 'pause' }), /changed|cancelled/i);
    if (action === 'background') h.controller.setForeground(false);
    if (action === 'reconnect') h.controller.reconnect();
    if (action === 'dispose') h.controller.dispose();
    h.advance(2000);
    await pending;
    assert.notEqual(h.controller.getSnapshot().snapshot.status.state, 'PAUSE');
    h.controller.dispose();
    assert.equal(h.timers.size, 0);
  });
}
