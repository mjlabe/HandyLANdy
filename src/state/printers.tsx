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
import { createModeController, type AppPrinterState } from './mode-controller';
import {
  cancelBackgroundChecks,
  forgetPrinterNotifications,
  observePrinter,
  refreshBackgroundRegistration,
  setPrinterDemoEnabled,
} from '@/notifications/runtime';

const PrinterContext = createContext<AppPrinterState | null>(null);

export function PrinterProvider({ children }: PropsWithChildren) {
  const [controller] = useState(() => {
    const initialForeground = AppState.currentState === 'active' || AppState.currentState === null;
    return createModeController({
      initialDemo: __DEV__ && process.env.EXPO_PUBLIC_PRINTER_PREVIEW === '1',
      initialForeground,
      createLiveController: () =>
        createPrinterController({
          repository: profileRepository,
          createSession: createPrinterSession,
          initialForeground,
        }),
      onModeChange: setPrinterDemoEnabled,
    });
  });
  const value = useSyncExternalStore<AppPrinterState>(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot,
  );
  const demoEnabled = !!value.demo;
  const [notificationError, setNotificationError] = useState<string>();
  const previousIds = useRef<string[]>([]);
  useEffect(() => {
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
      setPrinterDemoEnabled(false);
    };
  }, [controller]);
  useEffect(() => {
    if (demoEnabled) return;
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
  }, [value.profiles, value.loading, value.loadError, demoEnabled]);
  useEffect(() => {
    if (demoEnabled) return;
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
  }, [value.foreground, value.profile, value.snapshot, demoEnabled]);
  return (
    <PrinterContext
      value={{ ...value, notificationError: demoEnabled ? undefined : notificationError }}
    >
      {children}
    </PrinterContext>
  );
}

export function usePrinters() {
  const state = use(PrinterContext);
  if (!state) throw new Error('PrinterProvider is required.');
  return state;
}
