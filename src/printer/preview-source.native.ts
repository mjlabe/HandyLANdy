import { readPreviewArchive } from './ftps';
import { extractPreview, previewPaths } from './preview';
import { createNativeTlsSocket } from './tls-socket.native';
import type { PrinterProfile, PrinterStatus } from './types';

export async function loadPrintPreview(
  profile: PrinterProfile,
  accessCode: string,
  status: PrinterStatus,
  signal: AbortSignal,
): Promise<string | undefined> {
  const paths = previewPaths(status);
  if (!paths.length) return undefined;
  const archive = await readPreviewArchive(
    createNativeTlsSocket,
    profile,
    accessCode,
    paths,
    signal,
  );
  if (signal.aborted) return undefined;
  return extractPreview(archive, status.gcodeFile);
}
