import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createSessionCore,
  type SessionTransport,
  type TransportEvents,
} from '../src/printer/session-core';
import type { PrinterProfile, SessionSnapshot } from '../src/printer/types';

const profile: PrinterProfile = {
  id: 'one',
  name: 'Printer',
  host: 'printer.local',
  serial: 'SERIAL001',
  model: 'P1S',
  trustSelfSigned: true,
  cameraProtocol: 'jpeg',
};
function harness() {
  let clock = 0;
  let nextTimer = 0;
  const timers = new Map<number, { at: number; callback: () => void }>();
  const connections: {
    events: TransportEvents;
    transport: SessionTransport;
    closed: boolean;
    subscriptions: string[];
    requests: { topic: string; payload: string }[];
    ack?: (error?: Error) => void;
  }[] = [];
  const session = createSessionCore({
    now: () => clock,
    setTimer(callback, delay) {
      const id = ++nextTimer;
      timers.set(id, { at: clock + delay, callback });
      return id;
    },
    clearTimer(id) {
      timers.delete(id as number);
    },
    createTransport(_profile, _code, events) {
      const connection = {
        events,
        closed: false,
        subscriptions: [] as string[],
        requests: [] as { topic: string; payload: string }[],
        ack: undefined as ((error?: Error) => void) | undefined,
        transport: {} as SessionTransport,
      };
      connection.transport = {
        subscribe(topic, callback) {
          connection.subscriptions.push(topic);
          connection.ack = callback;
        },
        publish(topic, payload, callback) {
          connection.requests.push({ topic, payload });
          callback?.();
        },
        close() {
          connection.closed = true;
        },
      };
      connections.push(connection);
      return connection.transport;
    },
  });
  let snapshot: SessionSnapshot = { connection: 'disconnected', status: {} };
  session.subscribe((value) => {
    snapshot = value;
  });
  function advance(ms: number) {
    clock += ms;
    for (const [id, timer] of [...timers])
      if (timer.at <= clock) {
        timers.delete(id);
        timer.callback();
      }
  }
  return { session, connections, timers, advance, snapshot: () => snapshot };
}

test('session requests pushall and version only after subscription acknowledgement', () => {
  const h = harness();
  h.session.start(profile, '12345678');
  const c = h.connections[0];
  c.events.connected();
  assert.deepEqual(c.subscriptions, ['device/SERIAL001/report']);
  assert.equal(c.requests.length, 0);
  c.ack?.();
  assert.equal(h.snapshot().connection, 'connected');
  assert.deepEqual(
    c.requests.map((r) => JSON.parse(r.payload)),
    [
      { pushing: { sequence_id: '1', command: 'pushall' } },
      { info: { sequence_id: '2', command: 'get_version' } },
    ],
  );
  assert.ok(c.requests.every((r) => r.topic === 'device/SERIAL001/request'));
  h.session.stop();
});

test('pause publishes once and waits for reported state instead of trusting a publish callback', async () => {
  const h = harness();
  h.session.start(profile, '12345678');
  const c = h.connections[0];
  c.events.connected();
  c.ack?.();
  c.events.message(
    'device/SERIAL001/report',
    '{"print":{"gcode_state":"RUNNING","mc_percent":20}}',
  );
  let settled = false;
  const command = h.session.execute({ type: 'pause' }).then(() => {
    settled = true;
  });
  const request = JSON.parse(c.requests.at(-1)!.payload);
  assert.deepEqual(request, { print: { sequence_id: '3', command: 'pause', param: '' } });
  await Promise.resolve();
  assert.equal(settled, false);
  c.events.message('device/SERIAL001/report', '{"print":{"gcode_state":"PAUSE"}}');
  await command;
  assert.equal(settled, true);
  h.session.stop();
});

test('controls reject disconnected, stale, and inappropriate print states', async () => {
  const h = harness();
  await assert.rejects(h.session.execute({ type: 'stop' }), /connect/i);
  h.session.start(profile, '12345678');
  const c = h.connections[0];
  c.events.connected();
  c.ack?.();
  c.events.message('device/SERIAL001/report', '{"print":{"gcode_state":"IDLE"}}');
  await assert.rejects(h.session.execute({ type: 'pause' }), /running/i);
  await assert.rejects(h.session.execute({ type: 'light', on: true }), /light/i);
  c.events.message(
    'device/SERIAL001/report',
    '{"print":{"gcode_state":"PAUSE","print_error":123}}',
  );
  await assert.rejects(h.session.execute({ type: 'resume' }), /resolve.*issue/i);
  h.advance(30_000);
  await assert.rejects(h.session.execute({ type: 'stop' }), /fresh|stale/i);
  assert.equal(c.requests.length, 2);
  h.session.stop();
});

test('resume, stop, and light requests use fixed commands and observed confirmations', async () => {
  const h = harness();
  h.session.start({ ...profile, model: 'A1' }, '12345678');
  const c = h.connections[0];
  c.events.connected();
  c.ack?.();
  c.events.message(
    'device/SERIAL001/report',
    '{"print":{"gcode_state":"PAUSE","lights_report":[{"node":"chamber_light","mode":"off"}]}}',
  );
  const resume = h.session.execute({ type: 'resume' });
  assert.equal(JSON.parse(c.requests.at(-1)!.payload).print.command, 'resume');
  c.events.message('device/SERIAL001/report', '{"print":{"gcode_state":"RUNNING"}}');
  await resume;
  const light = h.session.execute({ type: 'light', on: true });
  assert.deepEqual(JSON.parse(c.requests.at(-1)!.payload), {
    system: {
      sequence_id: '4',
      command: 'ledctrl',
      led_node: 'chamber_light',
      led_mode: 'on',
      led_on_time: 500,
      led_off_time: 500,
      loop_times: 1,
      interval_time: 1000,
    },
  });
  c.events.message(
    'device/SERIAL001/report',
    '{"print":{"lights_report":[{"node":"chamber_light","mode":"on"}]}}',
  );
  await light;
  const stop = h.session.execute({ type: 'stop' });
  assert.equal(JSON.parse(c.requests.at(-1)!.payload).print.command, 'stop');
  c.events.message('device/SERIAL001/report', '{"print":{"gcode_state":"FAILED"}}');
  await stop;
  h.session.stop();
});

test('commands time out without replay and cancel on disconnect or a changed print', async () => {
  const h = harness();
  h.session.start(profile, '12345678');
  const c = h.connections[0];
  c.events.connected();
  c.ack?.();
  c.events.message(
    'device/SERIAL001/report',
    '{"print":{"gcode_state":"RUNNING","subtask_id":"one"}}',
  );
  const timeout = h.session.execute({ type: 'pause' });
  await assert.rejects(h.session.execute({ type: 'stop' }), /pending|waiting/i);
  h.advance(12_000);
  await assert.rejects(timeout, /confirm/i);
  const changed = h.session.execute({ type: 'stop' });
  c.events.message(
    'device/SERIAL001/report',
    '{"print":{"gcode_state":"RUNNING","subtask_id":"two"}}',
  );
  await assert.rejects(changed, /print.*changed/i);
  const cancelled = h.session.execute({ type: 'pause' });
  c.events.closed();
  await assert.rejects(cancelled, /connection.*changed/i);
  h.advance(1000);
  assert.equal(h.connections[1].requests.length, 0);
  h.session.stop();
});

test('printer rejection and publish failure remain separate from telemetry and redact errors', async () => {
  const h = harness();
  h.session.start(profile, '12345678');
  const c = h.connections[0];
  c.events.connected();
  c.ack?.();
  c.events.message('device/SERIAL001/report', '{"print":{"gcode_state":"RUNNING"}}');
  const rejected = h.session.execute({ type: 'pause' });
  c.events.message(
    'device/SERIAL001/report',
    '{"print":{"command":"pause","sequence_id":"3","result":"fail","reason":"secret=12345678"}}',
  );
  await assert.rejects(rejected, /rejected/i);
  assert.equal(h.snapshot().connection, 'connected');
  c.transport.publish = (_topic, _payload, callback) => callback?.(new Error('secret=12345678'));
  await assert.rejects(
    h.session.execute({ type: 'pause' }),
    (error) => !String(error).includes('12345678'),
  );
  assert.equal(h.snapshot().connection, 'connected');
  h.session.stop();
});

test('a replacement connection needs its own status before controls can publish', async () => {
  const h = harness();
  h.session.start(profile, '12345678');
  const first = h.connections[0];
  first.events.connected();
  first.ack?.();
  first.events.message(
    'device/SERIAL001/report',
    '{"print":{"gcode_state":"RUNNING","subtask_id":"old","mc_percent":70}}',
  );
  first.events.closed();
  h.advance(1000);
  const second = h.connections[1];
  second.events.connected();
  second.ack?.();
  await assert.rejects(h.session.execute({ type: 'stop' }), /fresh/i);
  assert.equal(second.requests.length, 2);
  second.events.message('device/SERIAL001/report', '{"print":{"nozzle_temper":210}}');
  await assert.rejects(h.session.execute({ type: 'stop' }), /active print/i);
  assert.equal(second.requests.length, 2);
  h.session.stop();
});

test('a status response cannot confirm a command whose write later fails', async () => {
  const h = harness();
  h.session.start(profile, '12345678');
  const c = h.connections[0];
  c.events.connected();
  c.ack?.();
  c.events.message('device/SERIAL001/report', '{"print":{"gcode_state":"RUNNING"}}');
  let write!: (error?: Error) => void;
  c.transport.publish = (_topic, _payload, callback) => {
    write = callback!;
  };
  let confirmed = false;
  const command = h.session.execute({ type: 'pause' }).then(() => {
    confirmed = true;
  });
  c.events.message('device/SERIAL001/report', '{"print":{"gcode_state":"PAUSE"}}');
  await Promise.resolve();
  assert.equal(confirmed, false);
  write(new Error('secret=12345678'));
  await assert.rejects(command, /could not be sent/i);
  assert.equal(h.snapshot().connection, 'connected');
  h.session.stop();
});

test('an obsolete command timeout cannot reject a newer command', async () => {
  const h = harness();
  h.session.start(profile, '12345678');
  const c = h.connections[0];
  c.events.connected();
  c.ack?.();
  c.events.message('device/SERIAL001/report', '{"print":{"gcode_state":"RUNNING"}}');
  const pause = h.session.execute({ type: 'pause' });
  const obsoleteTimeout = [...h.timers.values()][0].callback;
  c.events.message('device/SERIAL001/report', '{"print":{"gcode_state":"PAUSE"}}');
  await pause;
  const resume = h.session.execute({ type: 'resume' });
  obsoleteTimeout();
  c.events.message('device/SERIAL001/report', '{"print":{"gcode_state":"RUNNING"}}');
  await resume;
  h.session.stop();
});

test('A1 sessions filter unsupported sensors while retaining part cooling reports', () => {
  const h = harness();
  h.session.start({ ...profile, model: 'A1' }, '12345678');
  const c = h.connections[0];
  c.events.connected();
  c.ack?.();
  c.events.message(
    'device/SERIAL001/report',
    JSON.stringify({
      print: { chamber_temper: 5, big_fan1_speed: '0', big_fan2_speed: '0' },
    }),
  );
  assert.deepEqual(h.snapshot().status, {});
  c.events.message(
    'device/SERIAL001/report',
    JSON.stringify({
      print: { nozzle_temper: 210, cooling_fan_speed: '7', chamber_temper: 5 },
    }),
  );
  assert.equal(h.snapshot().status.nozzleTemperature, 210);
  assert.equal(h.snapshot().status.partFan, 47);
  assert.equal(h.snapshot().status.chamberTemperature, undefined);
  h.advance(15_000);
  assert.equal(h.snapshot().connection, 'connected');
  assert.equal(h.connections.length, 1);
  h.session.stop();
});

test('switching printers isolates late messages, subscription callbacks and reconnects', () => {
  const h = harness();
  h.session.start(profile, '12345678');
  const old = h.connections[0];
  old.events.connected();
  h.session.start({ ...profile, id: 'two', serial: 'SERIAL002' }, '87654321');
  old.ack?.();
  old.events.message('device/SERIAL001/report', '{"print":{"mc_percent":99}}');
  old.events.closed();
  assert.equal(old.closed, true);
  assert.equal(old.requests.length, 0);
  assert.equal(h.snapshot().status.progress, undefined);
  h.advance(60000);
  assert.equal(h.connections.length, 2);
  h.session.stop();
});

test('stop cancels pending reconnect and ignores callbacks from disposed attempts', () => {
  const h = harness();
  h.session.start(profile, '12345678');
  h.connections[0].events.closed();
  assert.equal(h.snapshot().connection, 'reconnecting');
  h.session.stop();
  h.advance(60000);
  h.connections[0].events.connected();
  assert.equal(h.connections.length, 1);
  assert.equal(h.timers.size, 0);
  assert.equal(h.snapshot().connection, 'disconnected');
});

test('report timeout reconnects with bounded retries and no raw errors or credentials', () => {
  const h = harness();
  h.session.start(profile, '12345678');
  for (let i = 0; i < 6; i++) {
    const c = h.connections[i];
    assert.ok(c);
    c.events.connected();
    c.ack?.();
    h.advance(15000);
    if (i < 5) {
      assert.equal(h.snapshot().connection, 'reconnecting');
      h.advance(15000);
    }
  }
  assert.equal(h.snapshot().connection, 'failed');
  assert.equal(h.connections.length, 6);
  assert.equal(h.timers.size, 0);
  assert.ok(!h.snapshot().error?.includes('12345678'));
});

test('valid report cancels request timeout; malformed messages leave timestamp untouched', () => {
  const h = harness();
  h.session.start(profile, '12345678');
  const c = h.connections[0];
  c.events.connected();
  c.ack?.();
  c.events.message('device/SERIAL001/report', '{');
  assert.equal(h.snapshot().status.lastReportAt, undefined);
  c.events.message('device/OTHER/report', '{"print":{"mc_percent":99}}');
  assert.equal(h.snapshot().status.lastReportAt, undefined);
  c.events.message('device/SERIAL001/report', '{"print":{"mc_percent":0}}');
  h.advance(20000);
  assert.equal(h.snapshot().connection, 'connected');
  assert.equal(h.snapshot().status.progress, 0);
  assert.equal(h.timers.size, 0);
  h.session.stop();
});

test('raw native errors never expose the access code and invalid profiles never connect', () => {
  const h = harness();
  h.session.start({ ...profile, serial: 'bad/+/topic' }, '12345678');
  assert.equal(h.connections.length, 0);
  assert.equal(h.snapshot().connection, 'failed');
  h.session.start(profile, '12345678');
  h.connections[0].events.error(new Error('Failed for password=12345678'));
  assert.equal(h.snapshot().connection, 'reconnecting');
  assert.equal(h.snapshot().error?.includes('12345678'), false);
  h.session.stop();
});

test('certificate failures identify the trust setting without exposing native details', () => {
  const h = harness();
  h.session.start(profile, '12345678');
  h.connections[0].events.error(
    Object.assign(new Error('secret=12345678'), { code: 'SELF_SIGNED_CERT_IN_CHAIN' }),
  );
  assert.match(h.snapshot().error ?? '', /certificate/i);
  assert.match(h.snapshot().error ?? '', /self-signed/i);
  assert.equal(h.snapshot().error?.includes('12345678'), false);
  h.session.stop();
});

test('missing status after MQTT login points to the serial number', () => {
  const h = harness();
  h.session.start(profile, '12345678');
  h.connections[0].events.connected();
  h.connections[0].ack?.();
  h.advance(15000);
  assert.match(h.snapshot().error ?? '', /no.*status/i);
  assert.match(h.snapshot().error ?? '', /serial number/i);
  h.session.stop();
});

test('connection timeout is distinct from a missing status report', () => {
  const h = harness();
  h.session.start(profile, '12345678');
  h.advance(15000);
  assert.match(h.snapshot().error ?? '', /connecting.*8883/i);
  assert.doesNotMatch(h.snapshot().error ?? '', /serial number/i);
  h.session.stop();
});

for (const [code, expected] of [
  ['ECONNREFUSED', /refused.*8883/i],
  ['EHOSTUNREACH', /unreachable/i],
  [5, /authentication/i],
] as const) {
  test(`connection error ${code} reports a specific cause without native text`, () => {
    const h = harness();
    h.session.start(profile, '12345678');
    h.connections[0].events.error(Object.assign(new Error('secret=12345678'), { code }));
    assert.match(h.snapshot().error ?? '', expected);
    assert.doesNotMatch(h.snapshot().error ?? '', /12345678/);
    h.session.stop();
  });
}
