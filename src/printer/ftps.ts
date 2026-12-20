import { Buffer } from 'buffer';
import type { TlsSocket, TlsSocketFactory } from './tls-types';
import type { PrinterProfile } from './types';

const MAX_REPLY_BYTES = 16 * 1024;
export const MAX_PREVIEW_ARCHIVE_BYTES = 32 * 1024 * 1024;
const failure = () => new Error('Print preview unavailable over FTPS.');

interface Reply {
  code: number;
  text: string;
}

/** Read-only implicit FTPS. Both channels use the saved printer's TLS policy. */
export async function readPreviewArchive(
  createSocket: TlsSocketFactory,
  profile: PrinterProfile,
  accessCode: string,
  paths: string[],
  signal: AbortSignal,
): Promise<Uint8Array> {
  const sockets = new Set<TlsSocket>();
  const replies: Reply[] = [];
  let pending: { resolve: (reply: Reply) => void; reject: (error: Error) => void } | undefined;
  let error: Error | undefined;
  let buffer = '';
  let multiline: string | undefined;
  let replyText = '';
  let replyBytes = 0;
  let rejectTransfer: ((error: Error) => void) | undefined;
  const disposeSocket = (socket: TlsSocket) => {
    sockets.delete(socket);
    socket.setTimeout(0);
    socket.removeAllListeners();
    socket.on('error', () => {});
    socket.destroy();
  };
  const fail = () => {
    error ??= failure();
    pending?.reject(error);
    pending = undefined;
    rejectTransfer?.(error);
    for (const socket of sockets) disposeSocket(socket);
  };
  const receive = () => {
    if (signal.aborted || error) return Promise.reject(error ?? failure());
    const reply = replies.shift();
    if (reply) return Promise.resolve(reply);
    return new Promise<Reply>((resolve, reject) => {
      pending = { resolve, reject };
    });
  };
  const socketFor = (port: number) => {
    if (signal.aborted || error) throw error ?? failure();
    const socket = createSocket(profile, port);
    sockets.add(socket);
    socket.on('error', fail);
    socket.on('timeout', fail);
    socket.setTimeout(15_000);
    return socket;
  };
  signal.addEventListener('abort', fail, { once: true });
  // Bound the entire attempt even if the peer continually sends small fragments.
  const deadline = setTimeout(fail, 45_000);
  try {
    if (!accessCode || /[\r\n\0]/.test(accessCode)) throw failure();
    const control = socketFor(990);
    control.on('close', fail);
    control.on('end', fail);
    control.on('data', (data) => {
      if (error) return;
      replyBytes += data.length;
      if (replyBytes > MAX_REPLY_BYTES) return fail();
      buffer += typeof data === 'string' ? data : Buffer.from(data).toString('utf8');
      let end;
      while ((end = buffer.indexOf('\r\n')) >= 0) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        replyText += `${line}\n`;
        const match = /^(\d{3})([ -])/.exec(line);
        if (!multiline && match?.[2] === '-') multiline = match[1];
        if (!match || match[2] !== ' ' || (multiline && multiline !== match[1])) continue;
        const reply = { code: Number(match[1]), text: replyText };
        multiline = undefined;
        replyText = '';
        replyBytes = Buffer.byteLength(buffer);
        if (pending) {
          const waiting = pending;
          pending = undefined;
          waiting.resolve(reply);
        } else {
          if (replies.length >= 8) return fail();
          replies.push(reply);
        }
      }
    });
    const expect = async (codes: number[]) => {
      const reply = await receive();
      if (!codes.includes(reply.code)) throw failure();
      return reply;
    };
    const command = (value: string, codes: number[]) => {
      if (signal.aborted || error || /[\r\n\0]/.test(value)) throw error ?? failure();
      control.write(Buffer.from(`${value}\r\n`), undefined, (writeError) => {
        if (writeError) fail();
      });
      return expect(codes);
    };
    await expect([220]);
    const login = await command('USER bblp', [230, 331]);
    if (login.code === 331) await command(`PASS ${accessCode}`, [230]);
    await command('PBSZ 0', [200]);
    await command('PROT P', [200]);
    await command('TYPE I', [200]);
    for (const path of paths) {
      if (!path.startsWith('/') || /[\r\n\0]/.test(path)) throw failure();
      const sizeReply = await command(`SIZE ${path}`, [213, 550]);
      if (sizeReply.code === 550) continue;
      const size = Number(/^213 (\d+)\s*$/.exec(sizeReply.text)?.[1]);
      if (!Number.isSafeInteger(size) || size <= 0 || size > MAX_PREVIEW_ARCHIVE_BYTES)
        throw failure();
      const passive = await command('PASV', [227]);
      const address = /\((\d+,\d+,\d+,\d+),(\d+),(\d+)\)/.exec(passive.text);
      if (!address) throw failure();
      const octets = `${address[1]},${address[2]},${address[3]}`.split(',').map(Number);
      if (octets.some((value) => value > 255)) throw failure();
      const port = Number(address[2]) * 256 + Number(address[3]);
      if (port < 1024 || port > 65535) throw failure();
      // Ignore the server-provided address; data must stay on this saved printer.
      const data = socketFor(port);
      let length = 0;
      const chunks: Uint8Array[] = [];
      const transfer = new Promise<Uint8Array>((resolve, reject) => {
        rejectTransfer = reject;
        let ended = false;
        data.on('data', (chunk) => {
          if (typeof chunk === 'string' || chunk.length > size - length) return fail();
          length += chunk.length;
          chunks.push(Uint8Array.from(chunk));
        });
        data.on('end', () => {
          ended = true;
          if (length !== size) return fail();
          resolve(Buffer.concat(chunks, size));
        });
        data.on('close', () => {
          if (!ended) fail();
        });
      });
      const completion = (async () => {
        await command(`RETR ${path}`, [125, 150]);
        await expect([226, 250]);
      })();
      const [archive] = await Promise.all([transfer, completion]);
      return archive;
    }
    throw failure();
  } catch {
    throw failure();
  } finally {
    clearTimeout(deadline);
    signal.removeEventListener('abort', fail);
    for (const socket of sockets) disposeSocket(socket);
  }
}
