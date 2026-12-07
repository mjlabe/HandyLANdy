import {
  createContext,
  use,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type PropsWithChildren,
} from 'react';
import { AppState } from 'react-native';
import { createPrinterSession } from '@/printer/session';
import { profileRepository } from '@/storage/repository';
import { createPrinterController } from './controller';
import type { PreviewPrinterState } from '@/dev/printer-preview';
import {
  cancelBackgroundChecks,
  forgetPrinterNotifications,
  observePrinter,
  refreshBackgroundRegistration,
} from '@/notifications/runtime';

const PrinterContext = createContext<PreviewPrinterState | null>(null);

export function PrinterProvider({ children }: PropsWithChildren) {
  const previewEnabled = __DEV__ && process.env.EXPO_PUBLIC_PRINTER_PREVIEW === '1';
  const [controller] = useState<ReturnType<typeof createPrinterController>>(() => {
    const initialForeground = AppState.currentState === 'active' || AppState.currentState === null;
    if (__DEV__ && previewEnabled) {
      const { createPreviewController } =
        require('@/dev/printer-preview') as typeof import('@/dev/printer-preview');
      return createPreviewController({ development: true, initialForeground });
    }
    return createPrinterController({
      repository: profileRepository,
      createSession: createPrinterSession,
      initialForeground,
    });
  });
  const value = useSyncExternalStore<PreviewPrinterState>(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot,
  );
  const [notificationError, setNotificationError] = useState<string>();
  const previousIds = useRef<string[]>([]);
  useEffect(() => {
    if (previewEnabled) cancelBackgroundChecks();
    void controller.start();
    controller.setForeground(AppState.currentState === 'active' || AppState.currentState === null);
    const subscription = AppState.addEventListener('change', (state) =>
      controller.setForeground(state === 'active'),
    );
    const timer = setInterval(() => controller.tick(), 1000);
    return () => {
      subscription.remove();
      clearInterval(timer);
      controller.dispose();
    };
  }, [controller, previewEnabled]);
  useEffect(() => {
    if (previewEnabled) return;
    if (value.loading || value.loadError) return;
    cancelBackgroundChecks();
    const removed = previousIds.current.filter(
      (id) => !value.profiles.some((profile) => profile.id === id),
    );
    previousIds.current = value.profiles.map((profile) => profile.id);
    void Promise.all([
      ...removed.map(forgetPrinterNotifications),
      refreshBackgroundRegistration(),
    ]).catch(() =>
      setNotificationError(
        'Printer alert settings could not be applied. Open printer settings and try again.',
      ),
    );
  }, [value.profiles, value.loading, value.loadError, previewEnabled]);
  useEffect(() => {
    if (previewEnabled) return;
    if (!value.foreground) return;
    cancelBackgroundChecks();
    const attempt = new AbortController();
    if (value.profile && value.snapshot.connection === 'connected') {
      void observePrinter(value.profile, value.snapshot.status, attempt.signal)
        .then(() => setNotificationError(undefined))
        .catch(() =>
          setNotificationError(
            'Printer alerts could not be updated. Check notification permission in printer settings.',
          ),
        );
    }
    return () => attempt.abort();
  }, [value.foreground, value.profile, value.snapshot, previewEnabled]);
  return <PrinterContext value={{ ...value, notificationError }}>{children}</PrinterContext>;
}

export function usePrinters() {
  const state = use(PrinterContext);
  if (!state) throw new Error('PrinterProvider is required.');
  return state;
}
