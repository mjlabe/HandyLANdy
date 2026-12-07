import { useRef, useState } from 'react';
import { Alert, View } from 'react-native';
import { commandProblem, PrinterCommandError } from '@/printer/commands';
import type { PrinterCommand } from '@/printer/types';
import { usePrinters } from '@/state/printers';
import { spacing, useTheme } from '@/theme';
import { isStatusStale } from '@/utils/format';
import { Action, Label, Notice, Section } from './ui';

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
    <Section>
      <Label variant="heading">Printer controls</Label>
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <View style={{ flex: 1 }}>
          <Action
            title={pauseCommand.type === 'resume' ? 'Resume print' : 'Pause print'}
            testID="pause-resume-print"
            secondary
            disabled={busy || !ready || commandProblem(pauseCommand, status) !== undefined}
            onPress={() => {
              void run(pauseCommand);
            }}
          />
        </View>
        <View style={{ flex: 1 }}>
          <Action
            title="Stop print"
            testID="stop-print"
            secondary
            destructive
            disabled={busy || !ready || commandProblem({ type: 'stop' }, status) !== undefined}
            onPress={confirmStop}
          />
        </View>
      </View>
      <Action
        title={
          status.lightOn === undefined
            ? 'Light unavailable'
            : status.lightOn
              ? 'Turn light off'
              : 'Turn light on'
        }
        testID="toggle-printer-light"
        secondary
        disabled={busy || !ready || status.lightOn === undefined}
        onPress={() => {
          void run({ type: 'light', on: !status.lightOn });
        }}
      />
      {busy && (
        <Label variant="caption" style={{ color: theme.muted }}>
          Waiting for printer confirmation…
        </Label>
      )}
      {!ready && (
        <Label variant="caption" style={{ color: theme.muted }}>
          Connect and wait for fresh status to use controls.
        </Label>
      )}
      {ready && commandProblem(pauseCommand, status) === 'issue' && (
        <Notice>Resolve the reported printer issue before resuming.</Notice>
      )}
      {failure && <Notice error>{failure}</Notice>}
    </Section>
  );
}
