import type { ConfigContext, ExpoConfig } from 'expo/config';

export default function appConfig({ config }: ConfigContext): ExpoConfig {
  const variant = process.env.APP_VARIANT?.trim() || 'production';
  if (variant !== 'production' && variant !== 'local')
    throw new Error('APP_VARIANT must be production or local.');
  if (variant === 'production') return config as ExpoConfig;
  return {
    ...config,
    // Keep the native project/product name stable across non-destructive prebuilds.
    name: config.name!,
    slug: 'handylandy-local',
    scheme: 'handylandy-local',
    ios: {
      ...config.ios,
      bundleIdentifier: 'org.handylandy.app.local',
      infoPlist: {
        ...config.ios?.infoPlist,
        CFBundleDisplayName: 'HandyLANdy Local',
      },
    },
    android: {
      ...config.android,
      package: 'org.handylandy.app.local',
    },
  };
}
