import type {
  PrinterCommand,
  PrinterProfile,
  PrinterSession,
  SessionSnapshot,
} from '../printer/types';
import { printChanged, PrinterCommandError } from '../printer/commands';
import type { ProfileRepository } from '../storage/profiles';

interface PrinterActions {
  reload(): Promise<void>;
  select(id: string): void;
  reconnect(): void;
  disconnect(): void;
  execute(target: { profileId: string; epoch: string }, command: PrinterCommand): Promise<void>;
  saveProfile(
    profile: PrinterProfile,
    accessCode: string,
    options?: { select?: boolean },
  ): Promise<void>;
  removeProfile(id: string): Promise<void>;
}
export interface PrinterState extends PrinterActions {
  profiles: PrinterProfile[];
  profile?: PrinterProfile;
  now: number;
  loading: boolean;
  loadError?: string;
  notificationError?: string;
  controlEpoch: string;
  accessCode?: string;
  foreground: boolean;
  enabled: boolean;
  refreshing: boolean;
  snapshot: SessionSnapshot;
}
interface ControllerDependencies {
  repository: ProfileRepository;
  createSession(): PrinterSession;
  now?: () => number;
  initialForeground?: boolean;
}
interface ControllerData {
  profiles: PrinterProfile[];
  selectedId?: string;
  now: number;
  loading: boolean;
  loadError?: string;
  accessCode?: string;
  foreground: boolean;
  enabled: boolean;
  refreshing: boolean;
  snapshot: SessionSnapshot;
}
const disconnected = (): SessionSnapshot => ({ connection: 'disconnected', status: {} });
const LOAD_ERROR =
  'Saved printers could not be loaded. Your saved data has not been cleared. Try again.';

/** External store owns cancellation and atomic selection; React only subscribes to it. */
export function createPrinterController({
  repository,
  createSession,
  now = Date.now,
  initialForeground = true,
}: ControllerDependencies) {
  let active = false;
  let lifecycle = 0;
  let connection = 0;
  let printEpoch = 0;
  let loadGeneration = 0;
  let session: PrinterSession | undefined;
  let unsubscribeSession: (() => void) | undefined;
  let pending: Promise<unknown> = Promise.resolve();
  const listeners = new Set<() => void>();
  let data: ControllerData = {
    profiles: [],
    now: now(),
    loading: true,
    foreground: initialForeground,
    enabled: true,
    refreshing: false,
    snapshot: disconnected(),
  };
  let snapshot: PrinterState;
  const buildSnapshot = (): PrinterState => ({
    profiles: data.profiles,
    profile: data.profiles.find((item) => item.id === data.selectedId),
    now: data.now,
    loading: data.loading,
    loadError: data.loadError,
    accessCode: data.accessCode,
    foreground: data.foreground,
    enabled: data.enabled,
    refreshing: data.refreshing,
    snapshot: data.snapshot,
    controlEpoch: `${connection}:${printEpoch}`,
    ...actions,
  });
  function publish(patch: Partial<ControllerData>) {
    data = { ...data, ...patch };
    snapshot = buildSnapshot();
    listeners.forEach((listener) => listener());
  }
  function cancelConnection() {
    connection++;
    unsubscribeSession?.();
    unsubscribeSession = undefined;
    const previous = session;
    session = undefined;
    previous?.stop();
  }
  function reconfigure(patch: Partial<ControllerData>) {
    if (!active) return;
    cancelConnection();
    const expected = connection;
    const expectedLifecycle = lifecycle;
    const next = { ...data, ...patch };
    const profile = next.profiles.find((item) => item.id === next.selectedId);
    const shouldConnect = !!profile && next.foreground && next.enabled;
    // One publication changes identity and removes every previous connection value.
    publish({
      ...patch,
      refreshing: shouldConnect && patch.refreshing === true,
      accessCode: undefined,
      snapshot: shouldConnect ? { connection: 'connecting', status: {} } : disconnected(),
    });
    const current = () => active && lifecycle === expectedLifecycle && connection === expected;
    if (!profile || !shouldConnect || !current()) return;
    void repository
      .getAccessCode(profile.id)
      .then((code) => {
        if (!current()) return;
        if (!code) {
          publish({
            snapshot: {
              connection: 'failed',
              status: {},
              error: 'The saved access code is unavailable. Edit this printer and enter it again.',
            },
            refreshing: false,
          });
          return;
        }
        try {
          const nextSession = createSession();
          session = nextSession;
          let started = false;
          unsubscribeSession = nextSession.subscribe((value) => {
            if (!current() || !started) return;
            if (
              printChanged(data.snapshot.status, value.status) ||
              (data.snapshot.connection === 'connected' && value.connection !== 'connected')
            )
              printEpoch++;
            publish({
              snapshot: value,
              refreshing:
                data.refreshing &&
                (value.connection === 'connecting' ||
                  (value.connection === 'connected' && value.status.lastReportAt === undefined)),
            });
          });
          publish({ accessCode: code });
          if (!current()) return;
          started = true;
          nextSession.start(profile, code);
        } catch {
          if (!current()) return;
          cancelConnection();
          publish({
            refreshing: false,
            accessCode: undefined,
            snapshot: {
              connection: 'failed',
              status: {},
              error:
                'The printer connection could not start. Try reconnecting from a native development build.',
            },
          });
        }
      })
      .catch(() => {
        if (current())
          publish({
            refreshing: false,
            snapshot: {
              connection: 'failed',
              status: {},
              error:
                'The access code could not be read from secure storage. Unlock your device and try again.',
            },
          });
      });
  }
  function serialize<T>(operation: () => Promise<T>): Promise<T> {
    const result = pending.then(operation);
    pending = result.catch(() => undefined);
    return result;
  }
  function selectedFrom(profiles: PrinterProfile[], preferred = data.selectedId) {
    return profiles.some((item) => item.id === preferred) ? preferred : profiles[0]?.id;
  }
  const actions: PrinterActions = {
    async execute(target, command) {
      if (target.profileId !== data.selectedId || target.epoch !== `${connection}:${printEpoch}`) {
        throw new PrinterCommandError('changed');
      }
      if (!active || !data.foreground || !data.enabled || !session)
        throw new PrinterCommandError('disconnected');
      const expected = connection;
      try {
        await session.execute({ ...command });
        if (connection !== expected) throw new PrinterCommandError('cancelled');
      } catch (error) {
        throw error instanceof PrinterCommandError ? error : new PrinterCommandError('send');
      }
    },
    async reload() {
      if (!active) return;
      const expectedLifecycle = lifecycle;
      const expectedLoad = ++loadGeneration;
      const current = () =>
        active && lifecycle === expectedLifecycle && loadGeneration === expectedLoad;
      publish({ loading: true, loadError: undefined });
      await serialize(async () => {
        if (!current()) return;
        try {
          const profiles = await repository.load();
          if (current())
            reconfigure({
              profiles,
              selectedId: selectedFrom(profiles),
              loading: false,
              loadError: undefined,
            });
        } catch {
          if (current()) publish({ loading: false, loadError: LOAD_ERROR });
        }
      });
    },
    select(id) {
      if (data.profiles.some((item) => item.id === id))
        reconfigure({ selectedId: id, enabled: true });
    },
    reconnect() {
      reconfigure({ enabled: true, refreshing: true });
    },
    disconnect() {
      reconfigure({ enabled: false });
    },
    async saveProfile(profile, accessCode, options) {
      const expectedLifecycle = lifecycle;
      const savedProfile: PrinterProfile = {
        id: profile.id,
        name: profile.name,
        host: profile.host,
        serial: profile.serial,
        model: profile.model,
        cameraProtocol: profile.cameraProtocol,
        trustSelfSigned: profile.trustSelfSigned,
        ...(profile.notifications ? { notifications: { ...profile.notifications } } : {}),
      };
      await serialize(async () => {
        if (!active || lifecycle !== expectedLifecycle) return;
        try {
          await repository.save(savedProfile, accessCode);
        } catch {
          throw new Error(
            'This printer could not be saved securely. Your previous selection has been preserved. Unlock the device and try again.',
          );
        }
        if (!active || lifecycle !== expectedLifecycle) return;
        const profiles = data.profiles.some((item) => item.id === savedProfile.id)
          ? data.profiles.map((item) => (item.id === savedProfile.id ? savedProfile : item))
          : [...data.profiles, savedProfile];
        reconfigure({
          profiles,
          selectedId: options?.select === false ? data.selectedId : savedProfile.id,
          enabled: options?.select === false ? data.enabled : true,
          loading: false,
          loadError: undefined,
        });
      });
    },
    async removeProfile(id) {
      const expectedLifecycle = lifecycle;
      await serialize(async () => {
        if (!active || lifecycle !== expectedLifecycle) return;
        try {
          await repository.remove(id);
        } catch {
          throw new Error(
            'The printer could not be removed. Your previous selection has been preserved. Try again.',
          );
        }
        if (!active || lifecycle !== expectedLifecycle) return;
        const profiles = data.profiles.filter((item) => item.id !== id);
        reconfigure({
          profiles,
          selectedId: selectedFrom(profiles),
          loading: false,
          loadError: undefined,
        });
      });
    },
  };
  snapshot = buildSnapshot();
  return {
    ...actions,
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async start() {
      if (active) return;
      active = true;
      lifecycle++;
      await actions.reload();
    },
    dispose() {
      if (!active) return;
      active = false;
      lifecycle++;
      loadGeneration++;
      cancelConnection();
      publish({ refreshing: false, accessCode: undefined, snapshot: disconnected() });
    },
    setForeground(foreground: boolean) {
      if (data.foreground !== foreground) reconfigure({ foreground, now: now() });
    },
    tick(time = now()) {
      if (active && data.foreground && time !== data.now) publish({ now: time });
    },
  };
}
