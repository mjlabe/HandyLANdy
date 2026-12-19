import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeReport } from '../src/printer/normalize';
import { validateProfile } from '../src/printer/validation';
import { createCameraAuth, JpegFrameParser, MAX_FRAME_BYTES } from '../src/printer/jpeg-parser';

const profile = {
  name: 'Workshop',
  host: '192.168.1.20',
  serial: '01P00A123456789',
  model: 'P1S',
  cameraProtocol: 'jpeg' as const,
  trustSelfSigned: true,
};

test('partial reports preserve absent readings and accept zero values', () => {
  const first = normalizeReport(
    {},
    JSON.stringify({
      print: { nozzle_temper: 210, bed_temper: 60, mc_percent: 45, subtask_name: 'Bracket' },
    }),
    10,
  )!;
  const next = normalizeReport(
    first,
    { print: { nozzle_temper: 0, mc_percent: 0, cooling_fan_speed: '0' } },
    20,
  )!;
  assert.equal(next.nozzleTemperature, 0);
  assert.equal(next.progress, 0);
  assert.equal(next.partFan, 0);
  assert.equal(next.bedTemperature, 60);
  assert.equal(next.jobName, 'Bracket');
  assert.equal(next.lastReportAt, 20);
  assert.equal(first.nozzleTemperature, 210);
});

test('remaining time is dated by its own report and refreshed without shifting on other reports', () => {
  const first = normalizeReport(
    {},
    { print: { gcode_state: 'RUNNING', subtask_id: '1', mc_remaining_time: 20 } },
    10,
  )!;
  const partial = normalizeReport(first, { print: { nozzle_temper: 210 } }, 20)!;
  assert.equal(partial.lastReportAt, 20);
  assert.equal(partial.remainingMinutes, 20);
  assert.equal(partial.remainingMinutesReportedAt, 10);

  const paused = normalizeReport(partial, { print: { gcode_state: 'PAUSE' } }, 30)!;
  const resumed = normalizeReport(paused, { print: { gcode_state: 'RUNNING' } }, 40)!;
  assert.equal(resumed.remainingMinutes, 20);
  assert.equal(resumed.remainingMinutesReportedAt, undefined);
  const updated = normalizeReport(resumed, { print: { mc_remaining_time: 15 } }, 50)!;
  assert.equal(updated.remainingMinutes, 15);
  assert.equal(updated.remainingMinutesReportedAt, 50);

  const nextJob = normalizeReport(updated, { print: { subtask_id: '2' } }, 60)!;
  assert.equal(nextJob.remainingMinutes, undefined);
  assert.equal(nextJob.remainingMinutesReportedAt, undefined);
  const zero = normalizeReport(nextJob, { print: { mc_remaining_time: 0 } }, 70)!;
  assert.equal(zero.remainingMinutes, 0);
  assert.equal(zero.remainingMinutesReportedAt, 70);
});

for (const model of ['A1', 'A1 Mini']) {
  test(`${model} ignores nonexistent chamber and auxiliary hardware`, () => {
    const status = normalizeReport(
      { chamberTemperature: 5, auxiliaryFan: 0, chamberFan: 0 },
      {
        print: {
          chamber_temper: 5,
          big_fan1_speed: '0',
          big_fan2_speed: '0',
          cooling_fan_speed: '0',
          nozzle_temper: 0,
        },
      },
      20,
      model,
    )!;
    assert.equal(status.chamberTemperature, undefined);
    assert.equal(status.auxiliaryFan, undefined);
    assert.equal(status.chamberFan, undefined);
    assert.equal(status.partFan, 0);
    assert.equal(status.nozzleTemperature, 0);
    assert.equal(status.lastReportAt, 20);
    assert.equal(
      normalizeReport(
        {},
        { print: { chamber_temper: 5, big_fan1_speed: '0', big_fan2_speed: '0' } },
        30,
        model,
      ),
      null,
    );
  });
}

test('enclosed printer reports retain chamber and auxiliary readings', () => {
  const status = normalizeReport(
    {},
    { print: { chamber_temper: 35, big_fan1_speed: '15', big_fan2_speed: '0' } },
    20,
    'X1 Carbon',
  )!;
  assert.equal(status.chamberTemperature, 35);
  assert.equal(status.auxiliaryFan, 100);
  assert.equal(status.chamberFan, 0);
});

test('notification fields preserve zero errors, clear resolved HMS, and ignore informational HMS', () => {
  const status = normalizeReport(
    {},
    {
      print: {
        subtask_id: '42',
        print_error: 123,
        hms: [
          { attr: 0x03001800, code: 0x00010003 },
          { attr: 1, code: 0x00040001 },
        ],
      },
    },
    10,
  )!;
  assert.equal(status.jobId, '42');
  assert.equal(status.printError, 123);
  assert.deepEqual(status.hmsErrors, ['0300180000010003']);
  const partial = normalizeReport(status, { print: { mc_percent: 50 } }, 20)!;
  assert.equal(partial.printError, 123);
  assert.deepEqual(partial.hmsErrors, status.hmsErrors);
  const cleared = normalizeReport(partial, { print: { print_error: 0, hms: [] } }, 30)!;
  assert.equal(cleared.printError, 0);
  assert.deepEqual(cleared.hmsErrors, []);
  const malformed = normalizeReport(
    status,
    { print: { hms: [{ attr: 1, code: false }], mc_percent: 60 } },
    40,
  )!;
  assert.deepEqual(malformed.hmsErrors, status.hmsErrors);
  assert.equal(normalizeReport(status, { print: { hms: [null], print_error: 1.5 } }, 50), null);
});

test('light reports preserve false and partial updates without inventing an unknown state', () => {
  const off = normalizeReport(
    {},
    { print: { lights_report: [{ node: 'chamber_light', mode: 'off' }] } },
    10,
  )!;
  assert.equal(off.lightOn, false);
  const partial = normalizeReport(off, { print: { mc_percent: 50 } }, 20)!;
  assert.equal(partial.lightOn, false);
  assert.equal(
    normalizeReport(
      off,
      {
        print: {
          lights_report: [
            null,
            { node: 'other', mode: 'on' },
            { node: 'chamber_light', mode: 'unknown' },
          ],
        },
      },
      30,
    ),
    null,
  );
  assert.equal(
    normalizeReport(off, { print: { lights_report: [{ node: 'chamber_light', mode: 'on' }] } }, 40)
      ?.lightOn,
    true,
  );
});

test('nested AMS deltas merge units and trays by identity', () => {
  const first = normalizeReport(
    {},
    {
      print: {
        ams: {
          ams: [
            {
              id: '0',
              humidity: '3',
              temp: 25,
              tray: [
                { id: '0', tray_type: 'PLA', tray_color: 'FF0000FF', remain: 90 },
                { id: '1', tray_type: 'PETG' },
              ],
            },
            { id: '1', tray: [{ id: '0', tray_type: 'ABS' }] },
          ],
        },
      },
    },
  )!;
  const next = normalizeReport(first, {
    print: { ams: { ams: [{ id: '0', humidity: '0', tray: [{ id: '0', remain: 0 }] }] } },
  })!;
  assert.equal(next.ams?.[0].humidity, 0);
  assert.equal(next.ams?.[0].temperature, 25);
  assert.deepEqual(next.ams?.[0].trays[0], {
    id: '0',
    material: 'PLA',
    color: '#FF0000',
    remaining: 0,
  });
  assert.equal(next.ams?.[0].trays[1].material, 'PETG');
  assert.equal(next.ams?.[1].trays[0].material, 'ABS');
});

test('malformed reports do not fabricate fresh readings', () => {
  for (const payload of [
    '{',
    'null',
    '[]',
    '{}',
    { print: null },
    { print: { mc_percent: false } },
    { print: { mc_percent: 'NaN' } },
  ]) {
    assert.equal(normalizeReport({ progress: 50 }, payload), null);
  }
  assert.equal(normalizeReport({}, { print: { mc_percent: 101 } }), null);
});

test('profile validation rejects URLs, invalid IPv4, MQTT topic wildcards, and missing credentials', () => {
  assert.deepEqual(validateProfile(profile, '12345678'), {});
  assert.deepEqual(validateProfile({ ...profile, host: 'printer.local' }, '12345678'), {});
  assert.ok(validateProfile({ ...profile, host: 'https://printer.local' }, '12345678').host);
  assert.ok(validateProfile({ ...profile, host: '999.168.1.20' }, '12345678').host);
  assert.ok(validateProfile({ ...profile, serial: 'bad/+/serial' }, '12345678').serial);
  assert.ok(validateProfile({ ...profile, name: '' }, '').name);
  assert.ok(validateProfile(profile, '').accessCode);
});

function frame(jpeg: Uint8Array) {
  const result = Buffer.alloc(16 + jpeg.length);
  result.writeUInt32LE(jpeg.length, 0);
  result.set(jpeg, 16);
  return result;
}

test('JPEG parser handles fragmented headers, bodies and multiple frames', () => {
  const frames: Uint8Array[] = [];
  const parser = new JpegFrameParser((jpeg) => frames.push(jpeg));
  const jpeg = Uint8Array.from([255, 216, 1, 2, 255, 217]);
  const bytes = Buffer.concat([frame(jpeg), frame(jpeg)]);
  for (const byte of bytes) parser.push(Uint8Array.of(byte));
  assert.deepEqual(frames, [jpeg, jpeg]);
  assert.equal(parser.bufferedBytes, 0);
});

test('JPEG parser bounds allocation and rejects invalid signatures', () => {
  for (const length of [0, 1, MAX_FRAME_BYTES + 1, 0xffffffff]) {
    const parser = new JpegFrameParser(() => assert.fail('invalid frame emitted'));
    const header = Buffer.alloc(16);
    header.writeUInt32LE(length);
    assert.throws(() => parser.push(header), /frame length/i);
    assert.equal(parser.bufferedBytes, 0);
  }
  const parser = new JpegFrameParser(() => assert.fail('invalid JPEG emitted'));
  assert.throws(() => parser.push(frame(Uint8Array.of(0, 1, 2, 3))), /JPEG/i);
  parser.reset();
  assert.equal(parser.bufferedBytes, 0);
});

test('camera auth has fixed fields and bounded credentials', () => {
  const auth = createCameraAuth('12345678');
  assert.equal(auth.length, 80);
  assert.equal(auth[0], 0x40);
  assert.equal(auth[5], 0x30);
  assert.equal(Buffer.from(auth.subarray(16, 20)).toString(), 'bblp');
  assert.equal(Buffer.from(auth.subarray(48, 56)).toString(), '12345678');
  assert.throws(() => createCameraAuth('x'.repeat(33)), /access code/i);
});
