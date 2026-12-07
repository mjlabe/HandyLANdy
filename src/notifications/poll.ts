import type { PrinterProfile, PrinterSession, PrinterStatus } from '../printer/types';
import type { ProfileRepository } from '../storage/profiles';

/** One short status connection; never opens a camera or keeps session retries alive. */
export function pollPrinter(
  profile: PrinterProfile,
  repository: Pick<ProfileRepository, 'getAccessCode'>,
  createSession: () => PrinterSession,
  signal: AbortSignal,
  timeoutMs = 5000,
): Promise<PrinterStatus> {
  return new Promise((resolve, reject) => {
    let finished = false;
    let session: PrinterSession | undefined;
    let unsubscribe: (() => void) | undefined;
    let settleTimer: ReturnType<typeof setTimeout> | undefined;
    let latest: PrinterStatus | undefined;
    const finish = (status?: PrinterStatus) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      clearTimeout(settleTimer);
      signal.removeEventListener('abort', cancel);
      unsubscribe?.();
      session?.stop();
      if (status) resolve(status);
      else reject(new Error('Printer status could not be checked.'));
    };
    const cancel = () => finish();
    const timer = setTimeout(cancel, timeoutMs);
    signal.addEventListener('abort', cancel, { once: true });
    if (signal.aborted) {
      finish();
      return;
    }
    void repository
      .getAccessCode(profile.id)
      .then((code) => {
        if (finished || signal.aborted) return;
        if (!code) {
          finish();
          return;
        }
        session = createSession();
        unsubscribe = session.subscribe((snapshot) => {
          if (finished) return;
          if (snapshot.connection === 'failed' || snapshot.connection === 'reconnecting') {
            finish();
            return;
          }
          if (
            snapshot.connection !== 'connected' ||
            snapshot.status.lastReportAt === undefined ||
            !snapshot.status.state
          )
            return;
          latest = snapshot.status;
          // Gather adjacent pushall fragments without extending the connection indefinitely.
          settleTimer ??= setTimeout(() => finish(latest), 300);
        });
        if (finished) unsubscribe();
        else session.start(profile, code);
      })
      .catch(() => finish());
  });
}
