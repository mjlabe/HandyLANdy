# Contributing

Bug reports, documentation improvements, and focused pull requests are welcome.
Discuss larger features before implementing them, especially printer controls,
credential handling, network access, or background monitoring.

## Run the checks

Use Node.js 22.13 or newer and npm. `.nvmrc` selects Node 22, matching CI.
The automated checks do not require Xcode or a printer. CI runs them on Linux:

```sh
npm ci
make check
```

Without Make, `npm run check` runs the same checks. Do not skip postinstall:
it applies the checked dependency patches described in the README.
Expo skills and other AI tools are optional; contributors do not need them to build or test.
For AI-assisted changes, follow [AGENTS.md](AGENTS.md). The official Expo/EAS skills are
checked into [`.agents/skills/`](.agents/skills/UPSTREAM.md) with a pinned upstream revision.

For local iOS builds, follow [Development](README.md#development). Expo Go cannot
load the app's TCP and VLC modules. Native projects are generated through Expo;
make changes in `app.json`, config plugins, and `src/`, rather than editing
generated `ios/` or `android/` files.

## Make a focused change

Follow the existing layout and TypeScript types. Keep route files in `src/app/`
thin, screens in `src/screens/`, reusable UI in `src/components/`, and transport,
storage, and notification logic in their respective modules.

Run `make format` to format code and `make format-check` to check it without edits.
`make check` includes the formatting check. Keep JSX and control flow readable.
Preserve valid zero and false readings;
represent unavailable readings explicitly. Avoid unrelated refactors and new
dependencies unless the change needs them. Include `package-lock.json` with
dependency changes and use the installed Expo compatibility-aware installer
for Expo dependencies.

Add regression tests for substantive protocol, storage, lifecycle, and build
changes. Cover failures, cancellation, and recovery as well as successful
behavior. Run `make check` after the final change. CI runs that same target.

## Report a bug or printer compatibility

Include:

- Steps to reproduce, expected behavior, and actual behavior.
- Printer model and firmware version.
- App version, operating system, and physical device or simulator.
- MQTT/camera transport involved, and whether the problem is reproducible.
- Sanitized errors or screenshots that help explain the problem.

Never share LAN access codes, authenticated camera URLs, signing keys, or
credential-store contents. Redact identifying printer details when sharing
logs. Use invented credentials in test fixtures. Report possible credential
exposure privately to a maintainer before posting reproductions publicly.

For a pull request, explain the resulting behavior, the checks run, and remaining
limits. Clearly distinguish automated fixtures, simulator results, and tests on
real hardware. Simulator builds do not establish real-printer or Android
compatibility. Background scheduling and battery use require device testing.

## Keep generated files local

Do not include `node_modules/`, `.expo/`, `ios/`, `android/`, `build/`, `dist/`,
app archives, provisioning profiles, or signing credentials. Avoid committing
machine-specific paths and settings. Keep dependency patches reproducible and
review them when upstream versions change.

The project's source is [MIT licensed](LICENSE). Preserve third-party notices
and review [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) when changing native
dependencies or distributing binaries.
