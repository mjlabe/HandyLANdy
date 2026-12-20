import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatCompletionTime,
  formatDuration,
  formatTemperature,
  isStatusStale,
} from '../src/utils/format';
import { createRtspsSource } from '../src/camera/source';

test('formats unavailable values separately from real zero readings', () => {
  assert.equal(formatTemperature(undefined), '—');
  assert.equal(formatTemperature(0), '0°');
  assert.equal(formatDuration(undefined), '—');
  assert.equal(formatDuration(0), '0 min');
  assert.equal(formatDuration(125), '2h 5m');
});

test('marks old or missing printer reports stale', () => {
  assert.equal(isStatusStale(undefined, 40_000), true);
  assert.equal(isStatusStale(1_000, 30_999), false);
  assert.equal(isStatusStale(1_000, 31_000), true);
});

test('completion time follows remaining-time reports and shows the date across midnight', () => {
  const reportedAt = new Date(2026, 11, 19, 23, 30).getTime();
  const status = {
    state: 'RUNNING',
    lastReportAt: reportedAt,
    remainingMinutes: 10,
    remainingMinutesReportedAt: reportedAt,
  };
  const timeOptions = { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' } as const;
  assert.equal(
    formatCompletionTime(status, reportedAt),
    new Date(2026, 11, 19, 23, 40).toLocaleString(undefined, timeOptions),
  );
  const next = {
    ...status,
    lastReportAt: reportedAt + 60_000,
    remainingMinutes: 40,
    remainingMinutesReportedAt: reportedAt + 60_000,
  };
  assert.equal(
    formatCompletionTime(next, next.lastReportAt),
    new Date(2026, 11, 20, 0, 11).toLocaleString(undefined, {
      ...timeOptions,
      month: 'short',
      day: 'numeric',
    }),
  );
});

test('completion time is unavailable without a current, positive estimate for an active print', () => {
  const status = {
    state: 'RUNNING',
    lastReportAt: 10_000,
    remainingMinutes: 1,
    remainingMinutesReportedAt: 10_000,
  };
  for (const patch of [
    { state: 'PAUSE' },
    { state: 'FINISH' },
    { state: 'IDLE' },
    { remainingMinutes: 0 },
    { remainingMinutes: undefined },
    { remainingMinutesReportedAt: undefined },
    { remainingMinutesReportedAt: -50_000 },
  ]) {
    assert.equal(formatCompletionTime({ ...status, ...patch }, 10_000), undefined);
  }
  assert.equal(formatCompletionTime(status, 40_000), undefined);
});

test('builds a credential-escaped RTSPS source with per-printer certificate choice', () => {
  const source = createRtspsSource('192.168.1.42', 'A@:/ #?%', false);
  assert.equal(source.uri, 'rtsps://bblp:A%40%3A%2F%20%23%3F%25@192.168.1.42:322/streaming/live/1');
  assert.equal(source.acceptInvalidCertificates, false);
  assert.ok(source.initOptions.includes('--rtsp-tcp'));
  assert.equal(
    createRtspsSource('printer.local', '12345678', true).acceptInvalidCertificates,
    true,
  );
});
