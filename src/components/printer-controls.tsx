import { useRef, useState } from 'react';
import { Alert, View } from 'react-native';
import { commandProblem, PrinterCommandError } from '@/printer/commands';
import type { PrinterCommand } from '@/printer/types';
import { usePrinters } from '@/state/printers';
import { spacing, useTheme } from '@/theme';
import { isStatusStale } from '@/utils/format';
import { IconButton } from './icon';
import { Label, Notice } from './ui';

export function PrinterControls() {
  const state = usePrinters();
  const theme = useTheme();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const pending = useRef(false);
  const confirming = useRef(false);
  const { status, connection } = state.snapshot;
  const target = { profileId: state.profile!.id, epoch: state.controlEpoch };
  const pauseCommand: PrinterCommand = { type: status.state === 'PAUSE' ? 'resume' : 'pause' };
  const ready =
    state.foreground &&
    state.enabled &&
    connection === 'connected' &&
    !isStatusStale(status.lastReportAt, state.now);

  async function run(command: PrinterCommand, expectedTarget = target) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setFailure(undefined);
    try {
      await state.execute(expectedTarget, command);
    } catch (error) {
      setFailure(
        error instanceof PrinterCommandError
          ? error.message
          : 'The command could not be confirmed. Check the printer.',
      );
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  function confirmStop() {
    if (pending.current || confirming.current) return;
    confirming.current = true;
    const expectedTarget = { ...target };
    Alert.alert(
      'Stop this print?',
      `Are you sure you want to stop ${status.jobName ? `“${status.jobName}” on ` : ''}${state.profile!.name}? A stopped print cannot be resumed.`,
      [
        {
          text: 'Keep printing',
          style: 'cancel',
          onPress: () => {
            confirming.current = false;
          },
        },
        {
          text: 'Stop print',
          style: 'destructive',
          onPress: () => {
            confirming.current = false;
            void run({ type: 'stop' }, expectedTarget);
          },
        },
      ],
      {
        cancelable: true,
        onDismiss: () => {
          confirming.current = false;
        },
      },
    );
  }

  return (
    <View style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <IconButton
          name={pauseCommand.type === 'resume' ? 'play' : 'pause'}
          label={pauseCommand.type === 'resume' ? 'Resume print' : 'Pause print'}
          testID="pause-resume-print"
          style={{ flex: 1, backgroundColor: theme.control }}
          disabled={busy || !ready || commandProblem(pauseCommand, status) !== undefined}
          onPress={() => {
            void run(pauseCommand);
          }}
        />
        <IconButton
          name="stop"
          label="Stop print"
          testID="stop-print"
          style={{ flex: 1, backgroundColor: theme.control }}
          destructive
          disabled={busy || !ready || commandProblem({ type: 'stop' }, status) !== undefined}
          onPress={confirmStop}
        />
        <IconButton
          name={status.lightOn ? 'lightOn' : 'light'}
          label={
            status.lightOn === undefined
              ? 'Light unavailable'
              : status.lightOn
                ? 'Turn light off'
                : 'Turn light on'
          }
          testID="toggle-printer-light"
          style={{ flex: 1, backgroundColor: theme.control }}
          selected={status.lightOn}
          disabled={busy || !ready || status.lightOn === undefined}
          onPress={() => {
            void run({ type: 'light', on: !status.lightOn });
          }}
        />
      </View>
      {busy && (
        <Label variant="caption" style={{ color: theme.muted }}>
          Waiting for printer confirmation…
        </Label>
      )}
      {ready && commandProblem(pauseCommand, status) === 'issue' && (
        <Notice>Resolve the reported printer issue before resuming.</Notice>
      )}
      {failure && <Notice error>{failure}</Notice>}
    </View>
  );
}
