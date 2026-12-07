import { createSessionCore, type TransportEvents } from '../printer/session-core';
import type { PrinterProfile } from '../printer/types';
import { createPrinterController, type PrinterState } from '../state/controller';

export interface PreviewControls {
  commandOutcome: 'confirm' | 'timeout';
  setCommandOutcome(outcome: 'confirm' | 'timeout'): void;
}

export type PreviewPrinterState = PrinterState & { preview?: PreviewControls };

interface PreviewDependencies {
  development: boolean;
  initialForeground?: boolean;
  now?: () => number;
  setTimer?: (callback: () => void, delay: number) => unknown;
  clearTimer?: (timer: unknown) => void;
}

const profile: PrinterProfile = {
  id: 'development-preview',
  name: 'Simulated P1S',
  host: 'preview.invalid',
  serial: 'SIMULATED001',
  model: 'P1S',
  cameraProtocol: 'jpeg',
  trustSelfSigned: false,
};

/** Development-only synthetic transport; uses the real session and controller. */
export function createPreviewController({ development, ...dependencies }: PreviewDependencies) {
  if (!development) throw new Error('Printer preview requires a development build.');
  const setTimer = dependencies.setTimer ?? ((callback, delay) => setTimeout(callback, delay));
  const clearTimer =
    dependencies.clearTimer ?? ((timer) => clearTimeout(timer as ReturnType<typeof setTimeout>));
  let commandOutcome: PreviewControls['commandOutcome'] = 'confirm';
  const listeners = new Set<() => void>();
  async function readOnly(): Promise<never> {
    throw new Error('Preview mode does not change saved printers.');
  }
  const readOnlyActions: Pick<PrinterState, 'saveProfile' | 'removeProfile'> = {
    saveProfile: readOnly,
    removeProfile: readOnly,
  };

  function createTransport(events: TransportEvents) {
    let closed = false;
    let reporting = false;
    let printState = 'RUNNING';
    let lightOn = true;
    const scheduled = new Set<unknown>();
    function schedule(callback: () => void, delay: number) {
      const timer = setTimer(() => {
        scheduled.delete(timer);
        if (!closed) callback();
      }, delay);
      scheduled.add(timer);
    }
    function report() {
      events.message(
        `device/${profile.serial}/report`,
        JSON.stringify({
          print: {
            gcode_state: printState,
            subtask_id: 'synthetic-print',
            subtask_name: 'Synthetic calibration cube',
            mc_percent: 42,
            mc_remaining_time: 38,
            layer_num: 84,
            total_layer_num: 200,
            nozzle_temper: 215,
            nozzle_target_temper: 220,
            bed_temper: 60,
            bed_target_temper: 60,
            cooling_fan_speed: '9',
            big_fan1_speed: '0',
            big_fan2_speed: '12',
            lights_report: [{ node: 'chamber_light', mode: lightOn ? 'on' : 'off' }],
          },
        }),
      );
    }
    function heartbeat() {
      report();
      schedule(heartbeat, 5000);
    }
    schedule(() => events.connected(), 0);
    return {
      subscribe(_topic: string, callback: (error?: Error) => void) {
        callback();
      },
      publish(_topic: string, payload: string, callback?: (error?: Error) => void) {
        const request = JSON.parse(payload) as {
          pushing?: { command?: string };
          info?: { command?: string };
          print?: { command?: string };
          system?: { command?: string; led_mode?: string };
        };
        if (request.pushing?.command === 'pushall') {
          if (!reporting) {
            reporting = true;
            schedule(heartbeat, 100);
          }
        } else if (request.info?.command !== 'get_version') {
          const command = request.print?.command ?? request.system?.command;
          if (!['pause', 'resume', 'stop', 'ledctrl'].includes(command ?? '')) {
            callback?.(new Error('Unsupported preview command.'));
            return;
          }
          if (commandOutcome === 'confirm')
            schedule(() => {
              if (command === 'pause') printState = 'PAUSE';
              if (command === 'resume') printState = 'RUNNING';
              if (command === 'stop') printState = 'IDLE';
              if (command === 'ledctrl') lightOn = request.system?.led_mode === 'on';
              report();
            }, 2000);
        }
        callback?.();
      },
      close() {
        closed = true;
        scheduled.forEach(clearTimer);
        scheduled.clear();
      },
    };
  }

  const controller = createPrinterController({
    now: dependencies.now,
    initialForeground: dependencies.initialForeground,
    repository: {
      async load() {
        return [{ ...profile }];
      },
      async getAccessCode(id) {
        return id === profile.id ? 'synthetic-transport-only' : null;
      },
      save: readOnly,
      remove: readOnly,
    },
    createSession: () =>
      createSessionCore({
        now: dependencies.now,
        setTimer,
        clearTimer,
        createTransport: (_profile, _code, events) => createTransport(events),
      }),
  });
  let previous: PrinterState | undefined;
  let snapshot: PreviewPrinterState | undefined;
  function setCommandOutcome(outcome: PreviewControls['commandOutcome']) {
    if (outcome === commandOutcome) return;
    commandOutcome = outcome;
    snapshot = undefined;
    listeners.forEach((listener) => listener());
  }
  return {
    ...controller,
    ...readOnlyActions,
    getSnapshot(): PreviewPrinterState {
      const current = controller.getSnapshot();
      if (!snapshot || previous !== current) {
        previous = current;
        snapshot = {
          ...current,
          ...readOnlyActions,
          accessCode: undefined,
          preview: { commandOutcome, setCommandOutcome },
        };
      }
      return snapshot;
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      const unsubscribe = controller.subscribe(listener);
      return () => {
        listeners.delete(listener);
        unsubscribe();
      };
    },
  };
}
