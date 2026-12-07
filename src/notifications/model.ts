import type { NotificationPreferences, PrinterStatus } from '../printer/types';

export interface NotificationCheckpoint {
  identity: string;
  state: string;
  progress?: number;
  cycle: number;
  completed: boolean;
  progressed: boolean;
  issue: string;
}

export interface PrinterAlert {
  kind: 'completed' | 'progress' | 'issue';
  body: string;
}

const active = (state: string) => ['RUNNING', 'PAUSE', 'PREPARE', 'SLICING'].includes(state);

export function evaluateNotifications(
  previous: NotificationCheckpoint | undefined,
  status: PrinterStatus,
  preferences: NotificationPreferences,
): { checkpoint: NotificationCheckpoint; alert?: PrinterAlert } {
  const state = status.state ?? previous?.state ?? '';
  const identity = status.jobId ?? status.jobName ?? previous?.identity ?? '';
  const newJob =
    !!previous &&
    ((identity !== '' && previous.identity !== '' && identity !== previous.identity) ||
      (active(state) && !active(previous.state)) ||
      (active(state) &&
        status.progress !== undefined &&
        previous.progress !== undefined &&
        status.progress + 5 < previous.progress));
  const baseline = newJob ? undefined : previous;
  const checkpoint: NotificationCheckpoint = {
    identity,
    state,
    progress: status.progress ?? baseline?.progress,
    cycle: (previous?.cycle ?? 0) + (newJob ? 1 : 0),
    completed: baseline?.completed ?? state === 'FINISH',
    progressed:
      baseline?.progressed ??
      (status.progress !== undefined && status.progress >= (preferences.progressPercent ?? 101)),
    issue: baseline?.issue ?? '',
  };
  if (baseline && baseline.progress === undefined && status.progress !== undefined) {
    checkpoint.progressed = status.progress >= (preferences.progressPercent ?? 101);
  }
  const codes = [
    ...(status.printError ? [status.printError.toString(16).padStart(8, '0').toUpperCase()] : []),
    ...(status.hmsErrors ?? []),
  ];
  const issue = codes.length
    ? codes.join(' · ')
    : state === 'PAUSE' || state === 'FAILED'
      ? state
      : '';
  let alert: PrinterAlert | undefined;
  if (
    preferences.enabled &&
    preferences.completed &&
    baseline &&
    active(baseline.state) &&
    state === 'FINISH' &&
    !baseline.completed
  ) {
    checkpoint.completed = true;
    alert = {
      kind: 'completed',
      body: `Printer reports the print is finished.${preferences.issues && codes.length ? ` It also reports issue code: ${codes.join(', ')}. Check the printer.` : ''}`,
    };
  } else if (preferences.enabled && preferences.issues && issue && issue !== checkpoint.issue) {
    alert = {
      kind: 'issue',
      body: `${state === 'PAUSE' ? 'Print paused.' : state === 'FAILED' ? 'Printer reports a failed print.' : 'Printer reports an issue.'}${codes.length ? ` Code: ${codes.join(', ')}.` : ''} Check the printer.`,
    };
  } else if (
    preferences.enabled &&
    preferences.progressPercent !== undefined &&
    baseline &&
    active(state) &&
    !checkpoint.progressed &&
    status.progress !== undefined &&
    status.progress >= preferences.progressPercent
  ) {
    checkpoint.progressed = true;
    alert = {
      kind: 'progress',
      body: `Print reached ${preferences.progressPercent}% (last reported ${Math.round(status.progress)}%).`,
    };
  }
  checkpoint.issue = issue;
  return { checkpoint, alert };
}
