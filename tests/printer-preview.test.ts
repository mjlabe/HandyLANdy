import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { zipSync } from 'fflate';
import { readPreviewArchive, MAX_PREVIEW_ARCHIVE_BYTES } from '../src/printer/ftps';
import { extractPreview, previewPaths } from '../src/printer/preview';
import { normalizeReport } from '../src/printer/normalize';
import type { PrinterProfile } from '../src/printer/types';

const profile: PrinterProfile = {
  id: 'one',
  name: 'Printer',
  host: 'printer.local',
  serial: 'SYNTHETIC001',
  model: 'P1S',
  trustSelfSigned: false,
  cameraProtocol: 'jpeg',
};

// Synthetic PNG header: verifies extraction bounds, not native image decoding.
function png(width = 128, height = 128) {
  const data = Buffer.alloc(24);
  data.set(Buffer.from('89504e470d0a1a0a', 'hex'));
  data.write('IHDR', 12);
  data.writeUInt32BE(width, 16);
  data.writeUInt32BE(height, 20);
  return data;
}

test('extracts only the current plate and rejects ambiguous or oversized thumbnails', () => {
  const image = png();
  const first = zipSync({ 'Metadata/plate_1.png': image });
  assert.equal(extractPreview(first), `data:image/png;base64,${image.toString('base64')}`);
  const multiple = zipSync({
    'Metadata/plate_1.png': image,
    'Metadata/plate_2.png': png(256),
    'Metadata/plate_2.gcode': Buffer.from('synthetic gcode'),
  });
  assert.equal(extractPreview(multiple), undefined);
  assert.equal(
    extractPreview(multiple, '/data/Metadata/plate_2.gcode'),
    `data:image/png;base64,${png(256).toString('base64')}`,
  );
  assert.equal(extractPreview(multiple, 'Metadata/plate_3.gcode'), undefined);
  for (const data of [png(4096), png(0), Buffer.alloc(24), Buffer.alloc(2 * 1024 * 1024 + 1)])
    assert.equal(extractPreview(zipSync({ 'Metadata/plate_1.png': data })), undefined);
  assert.equal(extractPreview(Buffer.from('malformed archive')), undefined);
  assert.equal(extractPreview(Buffer.alloc(MAX_PREVIEW_ARCHIVE_BYTES + 1)), undefined);
});

test('preview paths prefer the reported 3MF and directory without choosing unrelated files', () => {
  assert.deepEqual(previewPaths({ jobName: 'old name', gcodeFile: '/cache/Current.gcode.3mf' }), [
    '/cache/Current.gcode.3mf',
    '/Current.gcode.3mf',
    '/model/Current.gcode.3mf',
  ]);
  assert.equal(
    previewPaths({ jobName: 'Bracket', gcodeFile: 'Metadata/plate_2.gcode' })[0],
    '/Bracket.gcode.3mf',
  );
  for (const jobName of ['../other', 'name\r\nDELE file', 'nested/file', ''])
    assert.deepEqual(previewPaths({ jobName }), []);
  assert.deepEqual(previewPaths({}), []);
});

test('partial reports keep preview identity; a new job clears old file and name', () => {
  const first = normalizeReport(
    {},
    { print: { subtask_id: 'one', subtask_name: 'First', gcode_file: 'First.3mf' } },
    0,
  )!;
  const partial = normalizeReport(first, { print: { mc_percent: 5 } }, 1)!;
  assert.equal(partial.gcodeFile, 'First.3mf');
  const renamed = normalizeReport(partial, { print: { subtask_name: 'Second' } }, 2)!;
  assert.equal(renamed.gcodeFile, undefined);
  const next = normalizeReport(partial, { print: { subtask_id: 'two' } }, 2)!;
  assert.equal(next.gcodeFile, undefined);
  assert.equal(next.jobName, undefined);
  assert.deepEqual(previewPaths(next), []);
});

class Socket extends EventEmitter {
  destroyed = false;
  timeout = 0;
  constructor(readonly send: (command: string) => void = () => {}) {
    super();
  }
  write(data: Uint8Array, _encoding?: string, callback?: (error?: Error) => void) {
    this.send(Buffer.from(data).toString());
    callback?.();
    return true;
  }
  destroy() {
    this.destroyed = true;
  }
  setTimeout(ms: number) {
    this.timeout = ms;
  }
  pause() {}
  resume() {}
}

function fixture(
  options: {
    size?: number;
    rejectProtection?: boolean;
    stall?: boolean;
    extraBytes?: boolean;
    missingFirst?: boolean;
  } = {},
) {
  const image = zipSync({ 'Metadata/plate_1.png': png() });
  const commands: string[] = [];
  const connections: { profile: PrinterProfile; port: number }[] = [];
  let data: Socket;
  const control = new Socket((command) => {
    commands.push(command.trim());
    queueMicrotask(() => {
      let reply = '200 OK\r\n';
      if (command.startsWith('USER')) reply = '331 Password required\r\n';
      if (command.startsWith('PASS')) reply = '230 Logged in\r\n';
      if (command.startsWith('PROT') && options.rejectProtection)
        reply = '534 Protection denied\r\n';
      if (command.startsWith('SIZE')) reply = `213 ${options.size ?? image.length}\r\n`;
      if (command === 'SIZE /Missing.3mf\r\n' && options.missingFirst) reply = '550 Not found\r\n';
      if (command.startsWith('PASV')) reply = '227 Passive (10,0,0,99,195,80)\r\n';
      if (command.startsWith('RETR')) {
        control.emit('data', Buffer.from('150 Opening data\r\n'));
        data.emit('secureConnect');
        data.emit('data', image.subarray(0, 10));
        data.emit('data', image.subarray(10));
        if (options.extraBytes) data.emit('data', Uint8Array.of(1));
        data.emit('end');
        data.emit('close');
        control.emit('data', Buffer.from('226 Done\r\n'));
        return;
      }
      control.emit('data', Buffer.from(reply.slice(0, 2)));
      control.emit('data', Buffer.from(reply.slice(2)));
    });
  });
  const factory = (savedProfile: PrinterProfile, port: number) => {
    connections.push({ profile: savedProfile, port });
    if (port === 990) {
      if (!options.stall)
        queueMicrotask(() => control.emit('data', Buffer.from('220-Synthetic\r\n220 Ready\r\n')));
      return control;
    }
    data = new Socket();
    return data;
  };
  return { image, commands, connections, control, factory, data: () => data };
}

test('FTPS uses protected, read-only transfers and ignores a foreign passive address', async () => {
  const f = fixture();
  const archive = await readPreviewArchive(
    f.factory,
    profile,
    'synthetic-code',
    ['/Current.3mf'],
    new AbortController().signal,
  );
  assert.deepEqual(Uint8Array.from(archive), f.image);
  assert.deepEqual(f.commands, [
    'USER bblp',
    'PASS synthetic-code',
    'PBSZ 0',
    'PROT P',
    'TYPE I',
    'SIZE /Current.3mf',
    'PASV',
    'RETR /Current.3mf',
  ]);
  assert.deepEqual(
    f.connections.map(({ port }) => port),
    [990, 50000],
  );
  assert.ok(f.connections.every((connection) => connection.profile === profile));
  assert.equal(f.control.destroyed, true);
  assert.equal(f.data().destroyed, true);
  assert.equal(f.control.timeout, 0);
});

test('FTPS tries the next exact candidate when a job file is missing', async () => {
  const f = fixture({ missingFirst: true });
  const archive = await readPreviewArchive(
    f.factory,
    profile,
    'synthetic-code',
    ['/Missing.3mf', '/cache/Current.3mf'],
    new AbortController().signal,
  );
  assert.deepEqual(Uint8Array.from(archive), f.image);
  assert.ok(f.commands.includes('RETR /cache/Current.3mf'));
  assert.ok(!f.commands.includes('RETR /Missing.3mf'));
});

test('FTPS rejects oversized files, extra data, and unprotected channels without leaking credentials', async () => {
  for (const options of [
    { size: MAX_PREVIEW_ARCHIVE_BYTES + 1 },
    { extraBytes: true },
    { rejectProtection: true },
  ]) {
    const f = fixture(options);
    await assert.rejects(
      readPreviewArchive(
        f.factory,
        profile,
        'synthetic-code',
        ['/Current.3mf'],
        new AbortController().signal,
      ),
      (error: Error) => {
        assert.match(error.message, /preview unavailable/i);
        assert.doesNotMatch(error.message, /synthetic-code/);
        return true;
      },
    );
    assert.equal(f.control.destroyed, true);
    if (options.size || options.rejectProtection) assert.equal(f.connections.length, 1);
  }
});

test('abort and socket timeout settle pending FTPS work and ignore late events', async () => {
  for (const reason of ['abort', 'timeout']) {
    const f = fixture({ stall: true });
    const attempt = new AbortController();
    const request = readPreviewArchive(
      f.factory,
      profile,
      'synthetic-code',
      ['/Current.3mf'],
      attempt.signal,
    );
    if (reason === 'abort') attempt.abort();
    else f.control.emit('timeout');
    await assert.rejects(request, /preview unavailable/i);
    f.control.emit('data', Buffer.from('220 Late\r\n'));
    f.control.emit('error', new Error('synthetic-code'));
    assert.equal(f.commands.length, 0);
    assert.equal(f.control.destroyed, true);
  }
  const f = fixture();
  const archive = await readPreviewArchive(
    f.factory,
    profile,
    'synthetic-code',
    ['/Current.3mf'],
    new AbortController().signal,
  );
  assert.deepEqual(Uint8Array.from(archive), f.image);
});
