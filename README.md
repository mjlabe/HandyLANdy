# HandyLANdy

A React Native app for monitoring Bambu Lab printers over a local network. Built with Expo SDK 58 and TypeScript, with iOS as the first target.

View job progress, temperatures, fans, AMS data, and the camera for a saved printer. Live connections run in the foreground. Pause/resume, stop with confirmation, and reported light controls use the active LAN connection. Optional local notifications use short, best-effort background status checks. Cloud accounts and print uploads are outside the current scope.

## Support and privacy

- [Support](docs/support.md)
- [Privacy policy](docs/privacy.md)

## Development

For local iOS builds, install macOS, Xcode with an iOS simulator runtime, Node.js 22.13+, npm, Make, and CocoaPods. Local builds have been exercised with Xcode 27.0 and CocoaPods 1.16.2. Allow at least 10 GB of free disk space for native dependencies and build outputs.

```sh
make setup
make ios-sim CONFIGURATION=Release
```

`make setup` checks prerequisites and runs `npm ci`. Build targets use the installed Expo CLI, generate the native project, install pods, and compile with Xcode. Run targets install and launch the app; Debug builds also need Metro. Expo Go cannot load the native TCP and VLC libraries; use a native app build.

| Command                                                            | Purpose                                             |
| ------------------------------------------------------------------ | --------------------------------------------------- |
| `make start`                                                       | Start Metro for an installed development build      |
| `make ios-sim SIMULATOR='iPhone 17'`                               | Build and run on a simulator by name or UDID        |
| `make ios-device DEVICE='My iPhone' DEVELOPMENT_TEAM='AB12CD34EF'` | Build and run on a connected device                 |
| `make build-ios-sim`                                               | Build a simulator app without launching             |
| `make build-ios-device DEVELOPMENT_TEAM='AB12CD34EF'`              | Build a signed device app without launching         |
| `make check`                                                       | Run TypeScript, ESLint, and tests                   |
| `make format`                                                      | Format source, tests, and contributor configuration |
| `make format-check`                                                | Check formatting without changing files             |
| `make icons`                                                       | Generate PNG icons from `assets/icon.svg`           |

Use `make help` for all targets. List simulators with `xcrun simctl list devices available` and physical devices with `xcrun xcdevice list`. Without a selector, run targets prefer a booted simulator or require a single connected physical device.

Device builds require a trusted iPhone/iPad with Developer Mode enabled and an Apple signing identity configured in Xcode. Supply `DEVELOPMENT_TEAM` or set `ios.appleTeamId` in `app.json`. The build permits Xcode to register a selected physical device and update provisioning profiles. Change the bundle identifier if your team cannot provision `org.handylandy.app`. An Expo/EAS account is not required for local builds.

To keep a local test app alongside TestFlight, run `make ios-device-local DEVICE='My iPhone' DEVELOPMENT_TEAM='AB12CD34EF'`. It installs **HandyLANdy Local** with bundle ID `org.handylandy.app.local`, separate saved printers and access codes, and its own URL schemes. Debug builds connect to `make start-local` on port 8082. Add `CONFIGURATION=Release` for a standalone app without Metro, or use `make build-ios-device-local` to compile without installing. Local build products are in `build/ios-device-local/`. Standard targets keep the TestFlight app identity. Once paired, Xcode can install over Wi-Fi when the phone is unlocked, Developer Mode is enabled, and both devices are on the same reachable network.

Local builds temporarily configure the shared `ios/` project, then regenerate the regular app configuration after compilation, including build failures, before installing or starting Metro. Direct Xcode builds therefore use the regular **HandyLANdy** identity after the command finishes compiling. If the process is forcibly terminated before cleanup, run a standard build target to regenerate the regular configuration before using Xcode. Do not run Xcode and Make native builds concurrently.

Build-only targets default to Release and include the JavaScript bundle. Run targets default to Debug. Override either with `CONFIGURATION=Debug` or `CONFIGURATION=Release`. Debug apps need Metro when launched.

Known issue with the current Xcode 27.0 toolchain: Debug simulator builds can fail to link React Native C++ symbols. The quick start uses Release, the currently verified simulator build configuration. Use `make start` with an installed Debug build when working on live reload; the Debug linker issue remains unresolved.

Build products are under `build/ios-simulator/Build/Products/` or `build/ios-device/Build/Products/`, in the configuration's platform directory. They are `.app` bundles, not App Store archives or exported `.ipa` files. Simulator builds use ad-hoc signing to preserve Keychain entitlements without an Apple developer account.

Native projects and build outputs are generated and ignored. Update native configuration through `app.json` or config plugins, then rebuild. Build targets use non-destructive prebuilds; keep custom code out of `ios/` and `android/`, and do not run native builds concurrently in this checkout.

To explore without a printer, choose **Try demo** on the empty dashboard or the **Printers** screen. Demo mode is available in Debug, Release, TestFlight, and App Store builds. Readings and controls are labeled as simulated; no printer sockets, saved-profile changes, access-code reads, live camera, or notifications are used while in demo. You can choose a two-second simulated command confirmation or a 12-second timeout, then retry. Pull to refresh or use **Reset simulated print** to restart the simulated job. **Exit demo** returns to your saved printers. Demo selection is not saved across app restarts. For development, `make start-preview` starts a Debug app directly in demo after reloading; Release builds always start with real-printer mode.

## Connecting a printer

1. Keep the phone and printer on a reachable local network. Enable LAN access and LAN liveview as required by the printer firmware, and grant iOS Local Network permission. Some firmware requires LAN Only or Developer Mode for third-party access.
2. Enter the printer IP or hostname, serial number, and LAN access code in **Add printer**.
3. Choose a model and camera transport. The suggested transports are listed below and can be overridden.
4. Review the certificate option. Self-signed certificates are allowed by default for new printers; you can disable this in the profile. Traffic stays encrypted, but the printer's identity is not verified while this option is enabled. The setting applies only to that printer.

MQTT uses TLS port **8883**. Cameras use RTSPS port **322** or TLS JPEG port **6000**. Guest Wi-Fi isolation, VPNs, firewall rules, and changed printer IPs can prevent connections.

Print thumbnails are read from the job's 3MF file over FTPS (port **990** plus a passive data port). Both channels use TLS and the saved printer's certificate setting. The file must be available on printer storage. Missing thumbnails, ambiguous plates, unsupported transfers, and archives over 32 MiB retain the original printer artwork. Downloads stay in memory and stop when the dashboard loses focus, the app enters the background, or the connection or job changes. Pull to refresh to retry. Real-printer FTPS compatibility remains unverified; automated tests use synthetic protocol fixtures.

Profiles are stored locally with AsyncStorage; access codes use Keychain/Android Keystore through SecureStore. Web mode cannot save real printer credentials. Keep access codes and authenticated stream URLs out of logs, screenshots, and issue reports.

## Printer controls

Pause/resume, stop, and light controls require fresh printer status. Stop asks for confirmation; that confirmation expires when you switch printers, reconnect, or a different print is observed. Light controls are available only when the printer reports its light state.

Commands are never queued or replayed on reconnect. The app waits for a reported state change; a sent MQTT request alone is not shown as success. Firmware may require Developer Mode for LAN commands. Hardware/firmware command compatibility still needs verification on each printer.

## Notifications

In **Printer settings**, enable completion, issue, or progress notifications for each printer. Background checks are optional, use Wi-Fi only, and request an interval from 5–60 minutes (60 by default).

- The OS may delay checks for hours; Android schedules at least 15 minutes apart.
- On iOS, swiping the app closed stops background checks until you reopen it.
- Prints or issues entirely between checks can be missed. Completion alerts require a previously observed active print.
- Checks make at most three short connection attempts, then pause that printer until a successful foreground report or **Resume background checks**. Another Wi-Fi network is not assumed to be your home network.
- The camera stays off in the background. No push server or cloud account is needed.

For an opted-in printer, SecureStore allows access to its code while locked after the first unlock following a restart. Disabling background checks restores unlock-only access. Rebuild the native app after installing notification/background dependencies. Actual background scheduling and battery use require physical-device testing.

## Compatibility and verification

These model profiles suggest a transport; they do not establish hardware compatibility.

| Printer family       | Suggested camera |
| -------------------- | ---------------- |
| X1 / X1 Carbon / X1E | RTSPS            |
| P1P / P1S            | TLS JPEG         |
| A1 / A1 Mini         | TLS JPEG         |
| P2S                  | RTSPS            |
| H2D / H2S / H2C      | RTSPS            |

The iOS Release simulator build and automated checks have passed. An earlier A1 test supplied live MQTT telemetry over TLS, but its firmware version was not recorded. Keychain operations and TLS JPEG decoding have been exercised with synthetic loopback fixtures. Real camera streams, printer controls, notification delivery/scheduling, other printer models, physical-device signing, and the Android runtime remain unverified on hardware. Dual-nozzle-specific telemetry is not normalized.

The Android socket dependency validates certificate chains when verification is enabled but does not independently enable TLS hostname verification; iOS uses the connection hostname. React Native Directory marks the TCP and VLC wrappers as untested on the New Architecture, and the VLC wrapper's vector-icons dependency lacks metadata.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for setup, bug reports, testing expectations, and pull requests. The module boundaries are:

| Directory            | Responsibility                                         |
| -------------------- | ------------------------------------------------------ |
| `src/app/`           | Expo Router routes and navigation                      |
| `src/screens/`       | Screen components                                      |
| `src/components/`    | Shared UI                                              |
| `src/printer/`       | Protocol parsing, transports, and sessions             |
| `src/camera/`        | Camera rendering                                       |
| `src/state/`         | Selection and connection lifecycle                     |
| `src/storage/`       | Profile metadata and credentials                       |
| `src/notifications/` | Alert detection, background polling, and scheduling    |
| `scripts/`           | Local builds, asset generation, and dependency patches |
| `tests/`             | Node tests, run with `tsx`                             |

Run `make check` before submitting a change. It checks formatting, TypeScript, ESLint, and behavior. CI runs the same target on Linux. The additional `test:native` pass resolves MQTT with React Native package conditions. These checks do not replace a native build or hardware testing.

## Dependency patches

`npm ci` applies two version-checked patches. Both fail if upstream source changes and needs review:

- `scripts/patch-vlc.mjs` disables credential-bearing native diagnostics and surfaces generic iOS playback errors from `react-native-vlc-media-player` 1.0.98.
- `scripts/patch-expo.mjs` omits an optional toolbar decoration in `expo-dev-launcher` 58.0.21 that references an iOS 27.1 API unavailable in Xcode 27.0.

Review these patches when upgrading their dependencies and remove them when upstream fixes are available.

## License

HandyLANdy is [MIT licensed](LICENSE) and independent of Bambu Lab. [PandaBeFree](https://github.com/MiguelSchulz/panda-be-free) is the MIT-licensed LAN protocol reference; no source files were copied.

Dependency licenses are separate. The VLC wrapper includes MobileVLCKit/libVLC under LGPL terms. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for attribution, source links, and binary distribution requirements.
