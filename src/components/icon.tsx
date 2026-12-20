import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import { ActivityIndicator, Pressable, type ColorValue, type ViewStyle } from 'react-native';
import { radius, useTheme } from '@/theme';

const symbols = {
  printer: { ios: 'printer', android: 'print', web: 'print' },
  plus: { ios: 'plus', android: 'add', web: 'add' },
  settings: { ios: 'gearshape', android: 'settings', web: 'settings' },
  chevron: { ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' },
  network: { ios: 'point.3.connected.trianglepath.dotted', android: 'lan', web: 'lan' },
  profile: { ios: 'person.crop.circle', android: 'person', web: 'person' },
  expand: {
    ios: 'arrow.up.left.and.arrow.down.right',
    android: 'open_in_full',
    web: 'open_in_full',
  },
  pause: { ios: 'pause.fill', android: 'pause', web: 'pause' },
  play: { ios: 'play.fill', android: 'play_arrow', web: 'play_arrow' },
  stop: { ios: 'stop.fill', android: 'stop', web: 'stop' },
  light: { ios: 'lightbulb', android: 'lightbulb', web: 'lightbulb' },
  lightOn: { ios: 'lightbulb.fill', android: 'lightbulb', web: 'lightbulb' },
  fan: { ios: 'fan', android: 'air', web: 'air' },
  filament: { ios: 'circle.circle', android: 'layers', web: 'layers' },
  clock: { ios: 'clock', android: 'schedule', web: 'schedule' },
  close: { ios: 'xmark', android: 'close', web: 'close' },
} as const satisfies Record<string, SymbolViewProps['name']>;

export type IconName = keyof typeof symbols;

export function Icon({
  name,
  size = 22,
  color,
}: {
  name: IconName;
  size?: number;
  color?: ColorValue;
}) {
  const theme = useTheme();
  return (
    <SymbolView
      name={symbols[name]}
      tintColor={color ?? theme.text}
      size={size}
      style={{ width: size, height: size }}
    />
  );
}

export function IconButton({
  name,
  label,
  onPress,
  testID,
  inverse = false,
  disabled = false,
  loading = false,
  destructive = false,
  selected,
  style,
}: {
  name: IconName;
  label: string;
  onPress: () => void;
  testID?: string;
  inverse?: boolean;
  disabled?: boolean;
  loading?: boolean;
  destructive?: boolean;
  selected?: boolean;
  style?: ViewStyle;
}) {
  const theme = useTheme();
  const color = inverse
    ? theme.onCamera
    : destructive
      ? theme.danger
      : selected
        ? theme.accent
        : theme.text;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: disabled || loading, selected, busy: loading }}
      disabled={disabled || loading}
      testID={testID}
      onPress={onPress}
      hitSlop={4}
      style={({ pressed }) => [
        {
          width: 44,
          height: 44,
          alignItems: 'center',
          justifyContent: 'center',
          opacity: loading ? 1 : disabled ? 0.3 : pressed ? 0.5 : 1,
          borderRadius: radius.sm,
        },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={color} />
      ) : (
        <Icon name={name} color={color} />
      )}
    </Pressable>
  );
}
