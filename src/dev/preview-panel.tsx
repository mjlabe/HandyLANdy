import { Action, Label, Section } from '@/components/ui';
import { spacing, useTheme } from '@/theme';
import type { PreviewControls } from './printer-preview';

export function PreviewPanel({
  controls,
  onReset,
}: {
  controls: PreviewControls;
  onReset(): void;
}) {
  const theme = useTheme();
  const timeout = controls.commandOutcome === 'timeout';
  return (
    <Section style={{ gap: spacing.sm }}>
      <Label variant="heading">SIMULATED PRINTER</Label>
      <Label variant="caption" style={{ color: theme.muted }}>
        Development preview. Synthetic readings; no printer connection or saved changes.
      </Label>
      <Label variant="caption">
        {timeout
          ? 'Commands receive no confirmation and time out after 12 seconds.'
          : 'Commands receive a simulated confirmation after 2 seconds.'}
      </Label>
      <Action
        title={timeout ? 'Use simulated confirmations' : 'Simulate command timeouts'}
        testID="preview-command-outcome"
        secondary
        onPress={() => controls.setCommandOutcome(timeout ? 'confirm' : 'timeout')}
      />
      <Action title="Reset simulated print" testID="reset-preview" secondary onPress={onReset} />
    </Section>
  );
}

export function PreviewCamera() {
  const theme = useTheme();
  return (
    <Section style={{ minHeight: 150, justifyContent: 'center' }}>
      <Label variant="heading" style={{ textAlign: 'center' }}>
        Simulated camera
      </Label>
      <Label variant="caption" style={{ color: theme.muted, textAlign: 'center' }}>
        No live video or camera connection in preview mode.
      </Label>
    </Section>
  );
}
