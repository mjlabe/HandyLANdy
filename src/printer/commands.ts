import type { PrinterCommand, PrinterStatus } from './types';

const messages = {
  disconnected: 'Connect to the printer before using controls.',
  stale: 'Wait for fresh printer status before using controls.',
  busy: 'A command is pending. Wait for the printer to report its state.',
  pause: 'Pause is available only while a print is running.',
  resume: 'Resume is available only while a print is paused.',
  issue: 'Resolve the reported printer issue before resuming.',
  stop: 'There is no active print to stop.',
  light: 'The printer has not reported a controllable light state.',
  unsupported: 'This printer command is unsupported.',
  send: 'The command could not be sent. Check the printer before trying again.',
  timeout:
    'No confirming status arrived. Check the printer before retrying. Your firmware may require Developer Mode for LAN controls.',
  cancelled: 'The connection changed. The command outcome is unknown; check the printer.',
  changed: 'The print changed. Recheck the current print before using controls.',
  rejected: 'The printer rejected the command. Check its screen and Developer Mode setting.',
} as const;

export class PrinterCommandError extends Error {
  constructor(readonly reason: keyof typeof messages) {
    super(messages[reason]);
    this.name = 'PrinterCommandError';
  }
}

export const activePrint = (state?: string) =>
  ['RUNNING', 'PAUSE', 'PREPARE', 'SLICING'].includes(state ?? '');

export function commandProblem(
  command: PrinterCommand,
  status: PrinterStatus,
): keyof typeof messages | undefined {
  switch (command.type) {
    case 'pause':
      return status.state === 'RUNNING' ? undefined : 'pause';
    case 'resume':
      if (status.state !== 'PAUSE') return 'resume';
      return status.printError || status.hmsErrors?.length ? 'issue' : undefined;
    case 'stop':
      return activePrint(status.state) ? undefined : 'stop';
    case 'light':
      return typeof command.on === 'boolean' && typeof status.lightOn === 'boolean'
        ? undefined
        : 'light';
    default:
      return 'unsupported';
  }
}

export function printChanged(before: PrinterStatus, after: PrinterStatus) {
  const oldIdentity = before.jobId ?? before.jobName;
  const newIdentity = after.jobId ?? after.jobName;
  return (
    !!(oldIdentity && newIdentity && oldIdentity !== newIdentity) ||
    (activePrint(after.state) && before.state !== undefined && !activePrint(before.state)) ||
    (activePrint(before.state) &&
      activePrint(after.state) &&
      before.progress !== undefined &&
      after.progress !== undefined &&
      after.progress + 5 < before.progress)
  );
}

export function commandPayload(command: PrinterCommand, sequenceId: string) {
  if (command.type === 'light') {
    return {
      system: {
        sequence_id: sequenceId,
        command: 'ledctrl',
        led_node: 'chamber_light',
        led_mode: command.on ? 'on' : 'off',
        led_on_time: 500,
        led_off_time: 500,
        loop_times: 1,
        interval_time: 1000,
      },
    };
  }
  return { print: { sequence_id: sequenceId, command: command.type, param: '' } };
}

export function commandConfirmed(command: PrinterCommand, status: PrinterStatus) {
  switch (command.type) {
    case 'pause':
      return status.state === 'PAUSE';
    case 'resume':
      return status.state === 'RUNNING';
    case 'stop':
      return ['IDLE', 'FAILED', 'FINISH'].includes(status.state ?? '');
    case 'light':
      return status.lightOn === command.on;
  }
}

export function commandRejected(payload: string, command: PrinterCommand, sequenceId: string) {
  if (payload.length > 1024 * 1024) return false;
  try {
    const report = JSON.parse(payload);
    const reply = command.type === 'light' ? report?.system : report?.print;
    return (
      String(reply?.sequence_id) === sequenceId &&
      reply?.command === (command.type === 'light' ? 'ledctrl' : command.type) &&
      ['fail', 'failed', 'error'].includes(String(reply.result).toLowerCase())
    );
  } catch {
    return false;
  }
}
