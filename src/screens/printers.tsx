import { Column, Host, ListItem, Text as NativeText } from '@expo/ui';
import { router } from 'expo-router';
import { View } from 'react-native';
import { PrinterArt } from '@/components/printer-art';
import { Action, Label, Loading, Notice, Screen, Section } from '@/components/ui';
import { usePrinters } from '@/state/printers';
import { radius, useTheme } from '@/theme';

export default function PrintersScreen() {
  const state = usePrinters();
  const theme = useTheme();
  return (
    <Screen>
      <Label variant="caption" style={{ color: theme.muted }}>
        {state.demo
          ? 'Demo mode. This printer and its readings are simulated.'
          : 'Connect directly. No account required.'}
      </Label>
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
      ) : state.profiles.length ? (
        <Host matchContents={{ vertical: true }} style={{ width: '100%' }} seedColor={theme.accent}>
          <Column
            spacing={24}
            style={{
              width: '100%',
              padding: 16,
              backgroundColor: theme.surface,
              borderRadius: radius.md,
            }}
          >
            {state.profiles.map((profile) => (
              <ListItem
                key={profile.id}
                leading={<PrinterArt size={42} />}
                testID={`printer-${profile.id}`}
                onPress={() => {
                  state.select(profile.id);
                  router.replace('/');
                }}
                supportingText={
                  state.demo ? `${profile.model} · Simulated` : `${profile.model} · ${profile.host}`
                }
                trailing={
                  <NativeText>
                    {state.profile?.id === profile.id ? 'Selected' : 'Select'}
                  </NativeText>
                }
              >
                <NativeText>{profile.name}</NativeText>
              </ListItem>
            ))}
          </Column>
        </Host>
      ) : (
        <Section>
          <View style={{ alignItems: 'center', padding: 16 }}>
            <PrinterArt size={150} />
          </View>
          <Label variant="heading">No printers yet</Label>
          <Label style={{ color: theme.muted }}>
            Add a printer with its local IP, serial number, and LAN access code.
          </Label>
        </Section>
      )}
      {state.demo ? (
        <Action
          title="Exit demo"
          testID="exit-demo"
          onPress={() => {
            state.setDemoEnabled(false);
            router.replace('/');
          }}
        />
      ) : (
        <>
          <Action
            title="Add printer"
            testID="add-printer"
            disabled={state.loading || !!state.loadError}
            onPress={() => router.push('/profile')}
          />
          <Action
            title="Try demo"
            testID="try-demo"
            secondary
            onPress={() => {
              state.setDemoEnabled(true);
              router.replace('/');
            }}
          />
        </>
      )}
      {state.profile && !state.demo && (
        <Action
          title={`Settings for ${state.profile.name}`}
          secondary
          onPress={() =>
            router.push({ pathname: '/printer-settings', params: { id: state.profile!.id } })
          }
        />
      )}
    </Screen>
  );
}
