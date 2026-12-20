import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';

function resolvedConfig(variant: string) {
  return JSON.parse(
    execFileSync(
      process.execPath,
      ['node_modules/expo/bin/cli', 'config', '--type', 'public', '--json'],
      {
        encoding: 'utf8',
        env: { ...process.env, APP_VARIANT: variant, EXPO_OFFLINE: '1' },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    ),
  );
}

test('local config has its own identity while the standard config retains TestFlight identity', () => {
  const standard = resolvedConfig('');
  const local = resolvedConfig('local');
  assert.equal(standard.name, 'HandyLANdy');
  assert.equal(standard.slug, 'handylandy');
  assert.equal(standard.scheme, 'handylandy');
  assert.equal(standard.ios.bundleIdentifier, 'org.handylandy.app');
  assert.equal(standard.ios.infoPlist.CFBundleDisplayName, undefined);
  assert.equal(local.name, standard.name, 'native project name must remain stable');
  assert.equal(local.ios.infoPlist.CFBundleDisplayName, 'HandyLANdy Local');
  assert.equal(local.ios.bundleIdentifier, 'org.handylandy.app.local');
  assert.equal(local.android.package, 'org.handylandy.app.local');
  assert.equal(local.slug, 'handylandy-local');
  assert.equal(local.scheme, 'handylandy-local');
  assert.equal(
    local.ios.infoPlist.NSLocalNetworkUsageDescription,
    standard.ios.infoPlist.NSLocalNetworkUsageDescription,
  );
  assert.deepEqual(local.plugins, standard.plugins);
  assert.deepEqual(resolvedConfig('production'), standard);
});

test('an invalid app variant fails instead of silently building the TestFlight identity', () => {
  assert.throws(
    () => resolvedConfig('locla'),
    (error: unknown) => {
      assert.ok(error && typeof error === 'object' && 'stderr' in error);
      assert.match(String(error.stderr), /APP_VARIANT must be production or local/);
      return true;
    },
  );
});
