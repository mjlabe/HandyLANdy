import type { PrinterProfile, PrinterStatus } from './types';

export async function loadPrintPreview(
  _profile: PrinterProfile,
  _accessCode: string,
  _status: PrinterStatus,
  _signal: AbortSignal,
): Promise<string | undefined> {
  return undefined;
}
