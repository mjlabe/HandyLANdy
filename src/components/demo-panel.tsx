import { Action, Label, Section } from '@/components/ui';
import { spacing, useTheme } from '@/theme';
import type { DemoControls } from '@/printer/demo';

export function DemoPanel({
  controls,
  onReset,
  onExit,
}: {
  controls: DemoControls;
  onReset(): void;
  onExit(): void;
}) {
  const theme = useTheme();
  const timeout = controls.commandOutcome === 'timeout';
  return (
    <Section style={{ gap: spacing.sm }}>
      <Label variant="heading">DEMO MODE</Label>
      <Label variant="caption" style={{ color: theme.muted }}>
        Simulated readings and controls. No printer connection, saved changes, or notifications.
      </Label>
      <Label variant="caption">
        {timeout
          ? 'Commands receive no confirmation and time out after 12 seconds.'
          : 'Commands receive a simulated confirmation after 2 seconds.'}
      </Label>
      <Action
        title={timeout ? 'Use simulated confirmations' : 'Simulate command timeouts'}
        testID="demo-command-outcome"
        secondary
        onPress={() => controls.setCommandOutcome(timeout ? 'confirm' : 'timeout')}
      />
      <Action title="Exit demo" testID="exit-demo" onPress={onExit} />
      <Action title="Reset simulated print" testID="reset-demo" secondary onPress={onReset} />
    </Section>
  );
}

export function DemoCamera() {
  const theme = useTheme();
  return (
    <Section style={{ minHeight: 150, justifyContent: 'center' }}>
      <Label variant="heading" style={{ textAlign: 'center' }}>
        Simulated camera
      </Label>
      <Label variant="caption" style={{ color: theme.muted, textAlign: 'center' }}>
        No live video or camera connection in demo mode.
      </Label>
    </Section>
  );
}

export function DemoSettingsNotice({ onExit }: { onExit(): void }) {
  return (
    <Section>
      <Label variant="heading">Demo mode</Label>
      <Label>
        Connection and notification settings require a real printer. Exit demo to add or edit your
        printers. Your saved printers have not changed.
      </Label>
      <Action title="Exit demo" testID="exit-demo" onPress={onExit} />
    </Section>
  );
}
