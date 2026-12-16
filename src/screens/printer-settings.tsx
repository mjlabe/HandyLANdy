import { Host, Picker, Switch } from '@expo/ui';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Linking, TextInput, View } from 'react-native';
import { Action, Label, Loading, Notice, Screen, Section } from '@/components/ui';
import { DemoSettingsNotice } from '@/components/demo-panel';
import {
  defaultNotificationPreferences,
  notificationPreferences,
} from '@/notifications/preferences';
import {
  getNotificationRecord,
  notificationAvailability,
  refreshBackgroundRegistration,
  requestNotificationPermission,
  resumeBackgroundPolling,
} from '@/notifications/runtime';
import type { NotificationRecord } from '@/notifications/monitor';
import type { PrinterProfile } from '@/printer/types';
import { usePrinters } from '@/state/printers';
import { profileRepository } from '@/storage/repository';
import { radius, spacing, useTheme } from '@/theme';

export default function PrinterSettingsScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const state = usePrinters();
  const profile = state.profiles.find((item) => item.id === id);
  if (state.demo)
    return (
      <Screen>
        <DemoSettingsNotice
          onExit={() => {
            state.setDemoEnabled(false);
            router.replace('/');
          }}
        />
      </Screen>
    );
  if (state.loading)
    return (
      <Screen>
        <Loading />
      </Screen>
    );
  if (!profile)
    return (
      <Screen>
        <Notice error>This saved printer is unavailable.</Notice>
      </Screen>
    );
  return <PrinterSettingsEditor key={profile.id} profile={profile} />;
}

function PrinterSettingsEditor({ profile }: { profile: PrinterProfile }) {
  const state = usePrinters();
  const theme = useTheme();
  const [draft, setDraft] = useState(profile.notifications ?? defaultNotificationPreferences);
  const [progressText, setProgressText] = useState(String(draft.progressPercent ?? 75));
  const [availability, setAvailability] =
    useState<Awaited<ReturnType<typeof notificationAvailability>>>();
  const [record, setRecord] = useState<NotificationRecord>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([notificationAvailability(), getNotificationRecord(profile.id)])
      .then(([nextAvailability, nextRecord]) => {
        if (!cancelled) {
          setAvailability(nextAvailability);
          setRecord(nextRecord);
        }
      })
      .catch(() => {
        if (!cancelled)
          setFailure('Notification settings could not be read. Try reopening this screen.');
      });
    return () => {
      cancelled = true;
    };
  }, [profile.id, profile.notifications, state.foreground]);

  function toggle(
    label: string,
    value: boolean,
    onValueChange: (next: boolean) => void,
    disabled = false,
  ) {
    return (
      <Host matchContents={{ vertical: true }} style={{ width: '100%' }} seedColor={theme.accent}>
        <Switch
          label={label}
          value={value}
          disabled={busy || !availability?.supported || disabled}
          onValueChange={(next) => {
            setSaved(false);
            onValueChange(next);
          }}
        />
      </Host>
    );
  }

  async function save() {
    setBusy(true);
    setFailure(undefined);
    setSaved(false);
    try {
      if (
        draft.enabled &&
        !draft.completed &&
        !draft.issues &&
        draft.progressPercent === undefined
      ) {
        setFailure('Choose at least one notification type.');
        return;
      }
      const preferences = notificationPreferences({
        ...draft,
        ...(draft.progressPercent === undefined ? {} : { progressPercent: Number(progressText) }),
      });
      if (preferences.enabled && !(await requestNotificationPermission())) {
        setAvailability(await notificationAvailability());
        setFailure(
          'Notifications are not allowed. Enable them in system settings, then save again.',
        );
        return;
      }
      const accessCode = await profileRepository.getAccessCode(profile.id);
      if (!accessCode)
        throw new Error(
          'The saved access code is unavailable. Edit the connection and enter it again.',
        );
      await state.saveProfile({ ...profile, notifications: preferences }, accessCode, {
        select: false,
      });
      await refreshBackgroundRegistration();
      setAvailability(await notificationAvailability());
      setSaved(true);
    } catch {
      setFailure(
        'Settings could not be applied. Use a progress value from 1–99 and check the saved access code. Your current settings are shown when you reopen this screen.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function resume() {
    setBusy(true);
    setFailure(undefined);
    try {
      await resumeBackgroundPolling(profile.id);
      await refreshBackgroundRegistration();
      setRecord(await getNotificationRecord(profile.id));
    } catch {
      setFailure('Background checks could not be resumed. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <Stack.Screen options={{ title: profile.name }} />
      <Action
        title="Edit connection"
        secondary
        onPress={() => router.push({ pathname: '/profile', params: { id: profile.id } })}
      />
      <Section>
        <Label variant="heading">Notifications</Label>
        {toggle('Enable notifications', draft.enabled, (enabled) =>
          setDraft((current) => ({ ...current, enabled })),
        )}
        {toggle(
          'Print finished',
          draft.completed,
          (completed) => setDraft((current) => ({ ...current, completed })),
          !draft.enabled,
        )}
        {toggle(
          'Print issues',
          draft.issues,
          (issues) => setDraft((current) => ({ ...current, issues })),
          !draft.enabled,
        )}
        <Label variant="caption" style={{ color: theme.muted }}>
          Includes reported print errors, printer warnings, failed prints, and pauses. A pause may
          be intentional.
        </Label>
        {toggle(
          'Progress alert',
          draft.progressPercent !== undefined,
          (enabled) =>
            setDraft((current) => ({ ...current, progressPercent: enabled ? 75 : undefined })),
          !draft.enabled,
        )}
        {draft.progressPercent !== undefined && (
          <View style={{ gap: spacing.sm }}>
            <Label variant="label">Notify at percent (1–99)</Label>
            <TextInput
              accessibilityLabel="Progress notification percentage"
              testID="notification-progress"
              value={progressText}
              onChangeText={(text) => {
                setProgressText(text.replace(/\D/g, '').slice(0, 2));
                setSaved(false);
              }}
              keyboardType="number-pad"
              editable={draft.enabled && !busy}
              maxLength={2}
              style={{
                color: theme.text,
                backgroundColor: theme.background,
                padding: 12,
                minHeight: 44,
                borderRadius: radius.sm,
              }}
            />
          </View>
        )}
      </Section>
      <Section>
        <Label variant="heading">Background checks</Label>
        <Host matchContents={{ vertical: true }} style={{ width: '100%' }} seedColor={theme.accent}>
          <Picker
            accessibilityLabel="Background check interval"
            selectedValue={draft.intervalMinutes ?? 0}
            enabled={draft.enabled && !busy && availability?.supported === true}
            onValueChange={(minutes: number) => {
              setDraft((current) => ({ ...current, intervalMinutes: minutes || undefined }));
              setSaved(false);
            }}
          >
            <Picker.Item label="Off · only while app is open" value={0} />
            {Array.from({ length: 12 }, (_, index) => (index + 1) * 5).map((minutes) => (
              <Picker.Item
                key={minutes}
                label={`Request every ${minutes} minutes`}
                value={minutes}
              />
            ))}
          </Picker>
        </Host>
        <Notice>
          Wi-Fi only. The system chooses when to check and may wait hours. Android uses at least 15
          minutes. Swiping the app closed on iOS stops checks until you reopen it. Keep Background
          App Refresh enabled.
        </Notice>
        <Label variant="caption" style={{ color: theme.muted }}>
          Each check uses a short status connection, with up to 3 attempts. After 3 failures, this
          printer’s checks pause. Reconnect in the app or resume below when back on your printer’s
          Wi-Fi. The camera stays off.
        </Label>
        {draft.enabled && draft.intervalMinutes !== undefined && (
          <Label variant="caption" style={{ color: theme.muted }}>
            Background checks keep this printer’s access code in secure storage, readable while
            locked after the first unlock following a restart. Turning background checks off
            restores unlock-only access. No server or cloud account is used.
          </Label>
        )}
        {availability?.supported === false && (
          <Notice>Printer notifications require an iOS or Android app build.</Notice>
        )}
        {availability?.supported && !availability.backgroundAvailable && (
          <Notice>
            Background checks are unavailable or restricted on this device. Foreground alerts can
            still work.
          </Notice>
        )}
        {record?.lastAttemptAt !== undefined && (
          <Label variant="caption" style={{ color: theme.muted }}>
            Last background attempt: {new Date(record.lastAttemptAt).toLocaleString()}
          </Label>
        )}
        {record?.lastSuccessAt !== undefined && (
          <Label variant="caption" style={{ color: theme.muted }}>
            Last confirmed status: {new Date(record.lastSuccessAt).toLocaleString()}
          </Label>
        )}
        {record?.failedAttempts === 3 && (
          <Notice>
            Checks paused after 3 failed attempts. Reconnect or resume when back on the printer’s
            Wi-Fi.
          </Notice>
        )}
        {profile.notifications?.enabled && profile.notifications.intervalMinutes !== undefined && (
          <Action
            title="Resume background checks"
            secondary
            disabled={busy}
            onPress={() => {
              void resume();
            }}
          />
        )}
      </Section>
      {failure && <Notice error>{failure}</Notice>}
      {saved && (
        <Notice>
          Settings saved. Alerts need an observed print; events entirely between checks can be
          missed.
        </Notice>
      )}
      <Action
        title={busy ? 'Saving…' : 'Save settings'}
        testID="save-notification-settings"
        disabled={busy || !availability?.supported}
        onPress={() => {
          void save();
        }}
      />
      {availability?.supported && !availability.permitted && (
        <Action
          title="Open notification permissions"
          secondary
          onPress={() => {
            void Linking.openSettings();
          }}
        />
      )}
    </Screen>
  );
}
