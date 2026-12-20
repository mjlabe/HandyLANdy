import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Action, Label, Loading, Notice, Section } from '@/components/ui';
import { CameraPanel } from '@/components/camera-panel';
import { PrinterControls } from '@/components/printer-controls';
import { Icon, IconButton } from '@/components/icon';
import { PrinterArt } from '@/components/printer-art';
import { PrintPreview } from '@/components/print-preview';
import { DemoPanel } from '@/components/demo-panel';
import type { FilamentTray, PrinterStatus } from '@/printer/types';
import { printerCapabilities } from '@/printer/capabilities';
import { usePrinters } from '@/state/printers';
import { radius, spacing, useTheme } from '@/theme';
import {
  formatCompletionTime,
  formatDuration,
  formatPrintState,
  formatTemperature,
  isStatusStale,
} from '@/utils/format';

function DeviceHeader() {
  const state = usePrinters();
  const theme = useTheme();
  const { connection, status } = state.snapshot;
  const online = connection === 'connected' && !isStatusStale(status.lastReportAt, state.now);
  const description = !state.profile
    ? 'Direct LAN monitoring'
    : state.demo
      ? 'Simulated · no printer connection'
      : !state.foreground
        ? 'Paused in background'
        : online
          ? 'Online · LAN'
          : connection === 'connected'
            ? 'Waiting for status'
            : connection;
  return (
    <SafeAreaView edges={['top']} style={{ backgroundColor: theme.surface }}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          paddingLeft: spacing.md,
          paddingRight: spacing.sm,
          paddingVertical: spacing.xs,
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Choose printer"
          testID="open-printers"
          onPress={() => router.push('/printers')}
          style={{
            flex: 1,
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.sm,
            minHeight: 48,
          }}
        >
          <Icon name="printer" color={theme.accent} size={28} />
          <View style={{ flexShrink: 1, gap: 3 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
              <Label variant="heading" numberOfLines={1} style={{ flexShrink: 1 }}>
                {state.profile?.name ?? 'HandyLANdy'}
              </Label>
              <Icon name="chevron" size={10} color={theme.muted} />
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.xs }}>
              <View
                style={{
                  height: 5,
                  width: 5,
                  borderRadius: radius.full,
                  backgroundColor: online ? theme.accent : theme.muted,
                }}
              />
              <Label variant="caption" style={{ color: theme.muted }}>
                {description}
              </Label>
            </View>
          </View>
        </Pressable>
        <IconButton
          name="plus"
          label="Add printer"
          testID="add-printer"
          disabled={!!state.demo || state.loading || !!state.loadError}
          onPress={() => router.push('/profile')}
        />
        <IconButton
          name="settings"
          label="Printer settings"
          testID="open-printer-settings"
          disabled={!!state.demo || !state.profile || state.loading || !!state.loadError}
          onPress={() => {
            if (state.profile)
              router.push({ pathname: '/printer-settings', params: { id: state.profile.id } });
          }}
        />
      </View>
    </SafeAreaView>
  );
}

function JobSummary() {
  const state = usePrinters();
  const theme = useTheme();
  const { connection, status } = state.snapshot;
  const progress =
    status.progress === undefined ? undefined : Math.min(100, Math.max(0, status.progress));
  const printState = formatPrintState(status.state);
  const completionTime =
    state.foreground && connection === 'connected'
      ? formatCompletionTime(status, state.now)
      : undefined;
  const timeLeft = formatDuration(status.remainingMinutes);
  return (
    <Section style={{ gap: spacing.sm, padding: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View
          style={{
            width: 52,
            height: 52,
            borderRadius: radius.sm,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: theme.background,
          }}
        >
          {state.profile && !state.demo ? (
            <PrintPreview
              key={`${status.jobId}-${status.jobName}-${status.gcodeFile}`}
              profile={state.profile}
              accessCode={state.accessCode}
              status={status}
              enabled={state.foreground && state.enabled && connection === 'connected'}
            />
          ) : (
            <PrinterArt size={48} />
          )}
        </View>
        <View style={{ flex: 1, gap: spacing.xs }}>
          <Label variant="label" numberOfLines={1}>
            {status.jobName || 'Print details unavailable'}
          </Label>
          <Label variant="caption" style={{ color: theme.muted }}>
            {printState} · Layer {status.layer ?? '—'}/{status.totalLayers ?? '—'}
          </Label>
        </View>
        <View
          style={{
            alignItems: 'flex-end',
            justifyContent: 'center',
            gap: spacing.xs,
            minHeight: 44,
            maxWidth: '55%',
          }}
        >
          <Label variant="title" style={{ fontVariant: ['tabular-nums'] }}>
            {progress === undefined ? '—' : `${Math.round(progress)}%`}
          </Label>
          <View
            style={{
              flexDirection: 'row',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'flex-end',
              gap: spacing.xs,
            }}
          >
            <Label
              variant="caption"
              style={{
                color: completionTime === undefined ? theme.muted : theme.text,
                textAlign: 'right',
                fontVariant: ['tabular-nums'],
                flexShrink: 1,
              }}
            >
              {`${timeLeft} left`}
            </Label>
            {completionTime !== undefined && (
              <View
                accessible
                accessibilityLabel={`Estimated completion at ${completionTime}`}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 2, flexShrink: 1 }}
              >
                <Label variant="caption">(</Label>
                <Icon name="clock" size={11} />
                <Label
                  variant="caption"
                  style={{ fontVariant: ['tabular-nums'], flexShrink: 1, textAlign: 'right' }}
                >
                  {`${completionTime})`}
                </Label>
              </View>
            )}
          </View>
        </View>
      </View>
      <View
        accessibilityRole="progressbar"
        accessibilityValue={{
          min: 0,
          max: 100,
          now: progress,
          text: progress === undefined ? 'Progress unavailable' : `${progress} percent`,
        }}
        style={{
          height: 3,
          borderRadius: radius.full,
          backgroundColor: theme.control,
          overflow: 'hidden',
        }}
      >
        <View
          style={{ height: '100%', width: `${progress ?? 0}%`, backgroundColor: theme.accent }}
        />
      </View>
      <PrinterControls />
    </Section>
  );
}

function DeviceReadings({ status, model }: { status: PrinterStatus; model: string }) {
  const theme = useTheme();
  const capabilities = printerCapabilities(model);
  const hasEnclosureReadings =
    capabilities.chamberTemperature || capabilities.chamberFan || capabilities.auxiliaryFan;
  const fanLabel = (label: string) => (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
      <Icon name="fan" size={11} color={theme.muted} />
      <Label variant="caption" style={{ color: theme.muted }}>
        {label}
      </Label>
    </View>
  );
  const fanValue = (value?: number) => (value === undefined ? '—' : `${Math.round(value)}%`);
  const divider = () => (
    <View style={{ width: 1, height: 46, alignSelf: 'center', backgroundColor: theme.line }} />
  );
  const reading = (label: string, value?: number, target?: number) => (
    <View style={{ flex: 1, alignItems: 'center', gap: 3 }}>
      <Label variant="caption" style={{ color: theme.muted }}>
        {label}
      </Label>
      <Label variant="title" style={{ fontVariant: ['tabular-nums'] }}>
        {value === undefined ? '—' : Math.round(value)}
        <Label variant="caption" style={{ color: theme.muted }}>
          °C
        </Label>
      </Label>
      <Label variant="caption" style={{ color: theme.muted }}>
        / {target === undefined ? '—' : Math.round(target)}°C
      </Label>
    </View>
  );
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
      <Section
        style={{
          flexGrow: 2.4,
          flexBasis: 216,
          minHeight: 129,
          padding: 12,
          justifyContent: 'center',
        }}
      >
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'flex-start',
            gap: spacing.sm,
          }}
        >
          {reading('Nozzle', status.nozzleTemperature, status.nozzleTarget)}
          {divider()}
          {reading('Bed', status.bedTemperature, status.bedTarget)}
          {divider()}
          <View style={{ flex: 1, alignItems: 'center', gap: 3 }}>
            {fanLabel('Part')}
            <Label variant="title" style={{ fontVariant: ['tabular-nums'] }}>
              {fanValue(status.partFan)}
            </Label>
          </View>
        </View>
      </Section>
      {hasEnclosureReadings && (
        <Section style={{ flexGrow: 1, flexBasis: 96, padding: 12, gap: spacing.sm }}>
          {capabilities.chamberTemperature && (
            <View style={{ alignItems: 'center', gap: 3 }}>
              <Label variant="caption" style={{ color: theme.muted }}>
                Chamber
              </Label>
              <Label variant="heading">{formatTemperature(status.chamberTemperature)}</Label>
            </View>
          )}
          {capabilities.auxiliaryFan && (
            <View style={{ alignItems: 'center', gap: 3 }}>
              {fanLabel('Aux')}
              <Label variant="label">{fanValue(status.auxiliaryFan)}</Label>
            </View>
          )}
          {capabilities.chamberFan && (
            <View style={{ alignItems: 'center', gap: 3 }}>
              {fanLabel('Chamber')}
              <Label variant="label">{fanValue(status.chamberFan)}</Label>
            </View>
          )}
        </Section>
      )}
    </View>
  );
}

function Spool({ tray }: { tray: FilamentTray }) {
  const theme = useTheme();
  const color = tray.color ?? theme.control;
  return (
    <View
      accessibilityLabel={`Slot ${Number(tray.id) + 1}, ${tray.material ?? 'unknown material'}, ${tray.remaining === undefined ? 'remaining unavailable' : `${tray.remaining} percent remaining`}`}
      style={{ flex: 1, minWidth: 54, alignItems: 'center', gap: spacing.sm }}
    >
      <Label variant="caption" style={{ color: theme.muted }}>
        {tray.material || 'Empty'}
      </Label>
      <View style={{ width: 56, height: 72, alignItems: 'center', justifyContent: 'center' }}>
        <View
          style={{
            position: 'absolute',
            left: 7,
            right: 7,
            top: 7,
            bottom: 7,
            backgroundColor: color,
          }}
        />
        <View
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            bottom: 0,
            width: 21,
            borderRadius: 36,
            backgroundColor: color,
            borderWidth: 3,
            borderColor: theme.dark ? '#4D4D4D' : '#D5D5D5',
          }}
        />
        <View
          style={{
            position: 'absolute',
            right: 0,
            top: 0,
            bottom: 0,
            width: 22,
            borderRadius: 36,
            backgroundColor: theme.dark ? '#484848' : '#D1D1D1',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <View
            style={{
              height: 17,
              width: 6,
              borderRadius: 8,
              backgroundColor: theme.dark ? '#222222' : '#8A8A8A',
            }}
          />
        </View>
      </View>
      <Label variant="caption">
        A{Number(tray.id) + 1}{' '}
        <Label variant="caption" style={{ color: theme.muted }}>
          · {tray.remaining === undefined ? '—' : `${tray.remaining}%`}
        </Label>
      </Label>
    </View>
  );
}

function FilamentSection({ status }: { status: PrinterStatus }) {
  const theme = useTheme();
  return (
    <View style={{ gap: spacing.sm }}>
      {/* <Label variant="heading">Filament</Label> */}
      {status.ams?.length ? (
        status.ams.map((unit) => (
          <Section key={unit.id} style={{ padding: 12, gap: spacing.md }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
              <Icon name="filament" size={20} color={theme.accent} />
              <Label variant="label" style={{ flex: 1 }}>
                AMS {unit.id}
              </Label>
              <Label variant="caption" style={{ color: theme.muted }}>
                Humidity {unit.humidity ?? '—'} · {formatTemperature(unit.temperature)}
              </Label>
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
              {unit.trays.map((tray) => (
                <Spool key={tray.id} tray={tray} />
              ))}
            </View>
          </Section>
        ))
      ) : (
        <Section>
          <Label style={{ color: theme.muted }}>No AMS.</Label>
        </Section>
      )}
    </View>
  );
}

export default function DashboardScreen() {
  const state = usePrinters();
  const theme = useTheme();
  const { status, error } = state.snapshot;
  const stale = isStatusStale(status.lastReportAt, state.now);
  const [cameraAttempt, setCameraAttempt] = useState(0);
  return (
    <View style={{ flex: 1, backgroundColor: theme.background }}>
      <DeviceHeader />
      <ScrollView
        alwaysBounceVertical
        refreshControl={
          state.profile && !state.loading && !state.loadError ? (
            <RefreshControl
              refreshing={state.refreshing}
              tintColor={theme.accent}
              colors={[theme.accent]}
              accessibilityLabel="Refresh printer status and reconnect camera"
              onRefresh={() => {
                if (state.refreshing) return;
                setCameraAttempt((value) => value + 1);
                state.reconnect();
              }}
            />
          ) : undefined
        }
        contentInsetAdjustmentBehavior="never"
        contentContainerStyle={{
          padding: spacing.md,
          paddingTop: spacing.sm,
          paddingBottom: spacing.lg,
          gap: spacing.md,
          maxWidth: 760,
          width: '100%',
          alignSelf: 'center',
        }}
      >
        {state.loading ? (
          <Loading />
        ) : state.loadError ? (
          <>
            <Notice error>{state.loadError}</Notice>
            <Action
              title="Try again"
              onPress={() => {
                void state.reload();
              }}
            />
          </>
        ) : !state.profile ? (
          <>
            <View style={{ height: 260, alignItems: 'center', justifyContent: 'center' }}>
              <PrinterArt size={210} />
            </View>
            <Section>
              <Label variant="heading">Add your printer</Label>
              <Label style={{ color: theme.muted }}>
                View printer status and camera over your local network.
              </Label>
              <Action
                title="Add printer"
                testID="connect-first"
                onPress={() => router.push('/profile')}
              />
              <Action
                title="Try demo"
                testID="try-demo"
                secondary
                onPress={() => state.setDemoEnabled(true)}
              />
            </Section>
            <Label variant="caption" style={{ textAlign: 'center', color: theme.muted }}>
              Have your printer IP, serial number, and LAN access code ready.
            </Label>
          </>
        ) : (
          <>
            {state.demo && (
              <DemoPanel
                controls={state.demo}
                onReset={state.reconnect}
                onExit={() => state.setDemoEnabled(false)}
              />
            )}
            <CameraPanel key={`${state.profile.id}-${cameraAttempt}`} />
            {error && <Notice error>{error}</Notice>}
            {state.notificationError && <Notice error>{state.notificationError}</Notice>}
            {stale && status.lastReportAt !== undefined && (
              <Notice>
                Last report {Math.floor((state.now - status.lastReportAt) / 1000)} seconds ago.
                Readings may have changed.
              </Notice>
            )}
            <JobSummary key={state.profile.id} />
            <DeviceReadings status={status} model={state.profile.model} />
            <FilamentSection status={status} />
          </>
        )}
      </ScrollView>
    </View>
  );
}
