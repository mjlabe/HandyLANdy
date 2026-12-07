import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateNotifications } from '../src/notifications/model';
import { defaultNotificationPreferences } from '../src/notifications/preferences';
import { reconcileBackgroundRegistration } from '../src/notifications/registration';

const preferences = { ...defaultNotificationPreferences, enabled: true, progressPercent: 75 };

test('completion requires an observed job and survives repeated reports and process restarts', () => {
  assert.equal(
    evaluateNotifications(undefined, { state: 'FINISH', progress: 100 }, preferences).alert,
    undefined,
  );
  const running = evaluateNotifications(
    undefined,
    { state: 'RUNNING', progress: 50, jobName: 'Bracket' },
    preferences,
  );
  const finished = evaluateNotifications(
    JSON.parse(JSON.stringify(running.checkpoint)),
    { state: 'FINISH', progress: 100, jobName: 'Bracket' },
    preferences,
  );
  assert.equal(finished.alert?.kind, 'completed');
  assert.equal(
    evaluateNotifications(
      finished.checkpoint,
      { state: 'FINISH', progress: 100, jobName: 'Bracket' },
      preferences,
    ).alert,
    undefined,
  );
});

test('progress alerts cross a selected threshold once and reset for the next print', () => {
  const first = evaluateNotifications(undefined, { state: 'RUNNING', progress: 40 }, preferences);
  const reached = evaluateNotifications(
    first.checkpoint,
    { state: 'RUNNING', progress: 80 },
    preferences,
  );
  assert.equal(reached.alert?.kind, 'progress');
  assert.equal(
    evaluateNotifications(reached.checkpoint, { state: 'RUNNING', progress: 81 }, preferences)
      .alert,
    undefined,
  );
  const nextPrint = evaluateNotifications(
    reached.checkpoint,
    { state: 'RUNNING', progress: 0 },
    preferences,
  );
  assert.equal(nextPrint.alert, undefined);
  assert.equal(
    evaluateNotifications(nextPrint.checkpoint, { state: 'RUNNING', progress: 75 }, preferences)
      .alert?.kind,
    'progress',
  );
});

test('new job identity does not complete the previous print and initial high progress is not retroactive', () => {
  const first = evaluateNotifications(
    undefined,
    { state: 'RUNNING', jobId: '1', progress: 80 },
    preferences,
  );
  assert.equal(first.alert, undefined);
  assert.equal(
    evaluateNotifications(
      first.checkpoint,
      { state: 'FINISH', jobId: '2', progress: 100 },
      preferences,
    ).alert,
    undefined,
  );
  const fragment = evaluateNotifications(undefined, { state: 'RUNNING' }, preferences);
  assert.equal(
    evaluateNotifications(fragment.checkpoint, { state: 'RUNNING', progress: 80 }, preferences)
      .alert,
    undefined,
  );
});

test('issues notify once until resolved; pauses are described without guessing the cause', () => {
  const issue = evaluateNotifications(undefined, { state: 'PAUSE', printError: 123 }, preferences);
  assert.equal(issue.alert?.kind, 'issue');
  assert.match(issue.alert?.body ?? '', /0000007B/);
  assert.equal(
    evaluateNotifications(issue.checkpoint, { state: 'PAUSE', printError: 123 }, preferences).alert,
    undefined,
  );
  const recovered = evaluateNotifications(
    issue.checkpoint,
    { state: 'RUNNING', printError: 0 },
    preferences,
  );
  assert.equal(
    evaluateNotifications(recovered.checkpoint, { state: 'PAUSE', printError: 123 }, preferences)
      .alert?.kind,
    'issue',
  );
});

test('disabled notification types produce no alerts', () => {
  const disabled = { ...preferences, completed: false, issues: false, progressPercent: undefined };
  const first = evaluateNotifications(undefined, { state: 'RUNNING', progress: 10 }, disabled);
  assert.equal(
    evaluateNotifications(
      first.checkpoint,
      { state: 'FINISH', progress: 100, printError: 123 },
      disabled,
    ).alert,
    undefined,
  );
});

test('completion and a newly reported issue are both communicated without losing completion', () => {
  const running = evaluateNotifications(undefined, { state: 'RUNNING', progress: 80 }, preferences);
  const finished = evaluateNotifications(
    running.checkpoint,
    { state: 'FINISH', progress: 100, printError: 123 },
    preferences,
  );
  assert.equal(finished.alert?.kind, 'completed');
  assert.match(finished.alert?.body ?? '', /finished/);
  assert.match(finished.alert?.body ?? '', /0000007B/);
  assert.equal(
    evaluateNotifications(
      finished.checkpoint,
      { state: 'FINISH', progress: 100, printError: 123 },
      preferences,
    ).alert,
    undefined,
  );
});

test('background interval changes re-register the task and disabling removes it', async () => {
  let interval: number | undefined;
  const calls: string[] = [];
  const api = {
    async isRegistered() {
      return interval !== undefined;
    },
    async getInterval() {
      return interval;
    },
    async register(value: number) {
      interval = value;
      calls.push(`register:${value}`);
    },
    async unregister() {
      interval = undefined;
      calls.push('unregister');
    },
  };
  await reconcileBackgroundRegistration(api, 60);
  await reconcileBackgroundRegistration(api, 60);
  await reconcileBackgroundRegistration(api, 5);
  await reconcileBackgroundRegistration(api);
  assert.deepEqual(calls, ['register:60', 'unregister', 'register:15', 'unregister']);
});
