import { test, expect } from '@playwright/test';
// By file path: the library's entry points pull in modules that do not load
// in Node (see errors.spec.ts); this file is constants only.
import {
  CREDENTIAL_ANCHORED_ESTABLISHMENT_STAGES,
  CREDENTIAL_ANCHORED_ESTABLISHMENT_STAGE_ALIASES,
} from '../node_modules/@interop/wallet-core/dist/clientAnnex/stages.js';
import { SIGNUP_START, SIGNUP_STEPS, signupMilestones, signupProgressTracker, type SignupProgress } from '../src/lib/identity/signupProgress';

// Node-side unit assertions over what the Create account page shows while an
// account is made (#289); no browser involved.

const STAGES: readonly string[] = CREDENTIAL_ANCHORED_ESTABLISHMENT_STAGES;

function tracked(stages: readonly string[] = STAGES) {
  const reports: SignupProgress[] = [];
  const tracker = signupProgressTracker({
    establishmentStages: stages,
    aliases: CREDENTIAL_ANCHORED_ESTABLISHMENT_STAGE_ALIASES,
    onProgress: (progress) => reports.push(progress),
  });
  return { reports, tracker };
}

// signUp's order: its own milestones, the ceremony's stages, and the
// registration just before the ceremony's last stage
function runWholeSignup(tracker: ReturnType<typeof tracked>['tracker'], stages: readonly string[] = STAGES) {
  tracker.reach('passphrase');
  tracker.reach('storage');
  tracker.reach('identity');
  for (const stage of stages.slice(0, -1)) {
    tracker.establishment(stage);
  }
  tracker.reach('register');
  tracker.establishment(stages[stages.length - 1]);
  tracker.done();
}

test('the three steps are the agreed text, in order', () => {
  expect([...SIGNUP_STEPS]).toEqual(['Securing your passphrase', 'Setting up your wallet', 'Finishing up']);
  expect(SIGNUP_START).toEqual({ step: 0, label: 'Securing your passphrase', fraction: 0 });
});

test('a whole sign-up shows only the three steps, each once and in order', () => {
  const { reports, tracker } = tracked();
  runWholeSignup(tracker);
  const labels = reports.map((report) => report.label);
  expect(new Set(labels)).toEqual(new Set(SIGNUP_STEPS));
  expect(labels.filter((label, index) => label !== labels[index - 1])).toEqual([...SIGNUP_STEPS]);
  expect(reports.every((report) => report.label === SIGNUP_STEPS[report.step])).toBe(true);
});

test('the bar starts empty, rises with every milestone and is full only at the end', () => {
  const { reports, tracker } = tracked();
  runWholeSignup(tracker);
  const fractions = reports.map((report) => report.fraction);
  expect(fractions[0]).toBe(0);
  expect(reports.length).toBe(signupMilestones(STAGES).length + 1);
  for (let index = 1; index < fractions.length; index++) {
    expect(fractions[index]).toBeGreaterThan(fractions[index - 1]);
  }
  expect(fractions.slice(0, -1).every((fraction) => fraction < 1)).toBe(true);
  expect(fractions[fractions.length - 1]).toBe(1);
});

test('a milestone behind the furthest one reports nothing, so nothing moves back', () => {
  const { reports, tracker } = tracked();
  tracker.reach('identity');
  tracker.establishment('account-log-read');
  const before = reports.length;
  tracker.reach('passphrase');
  tracker.reach('storage');
  tracker.establishment('interim-bind');
  tracker.establishment('account-log-read');
  expect(reports.length).toBe(before);
  expect(reports[before - 1].label).toBe('Finishing up');
});

test('a stage name the list does not hold reports nothing', () => {
  const { reports, tracker } = tracked();
  tracker.reach('passphrase');
  tracker.establishment('a-stage-added-later');
  expect(reports.length).toBe(1);
});

test('a stage reported under its other name counts as the stage', () => {
  const { reports, tracker } = tracked();
  tracker.establishment('roster-delivered-epochs');
  const index = signupMilestones(STAGES).findIndex((milestone) => milestone.key === 'establishment:collection-epochs');
  expect(reports).toEqual([{ step: 1, label: 'Setting up your wallet', fraction: index / signupMilestones(STAGES).length }]);
});

test('nothing is reported after the account is ready', () => {
  const { reports, tracker } = tracked();
  runWholeSignup(tracker);
  const count = reports.length;
  tracker.establishment('controller-promotion');
  tracker.done();
  expect(reports.length).toBe(count);
});

test('the steps never go back for any stage list the library might hold', () => {
  for (const stages of [[], ['one', 'two'], ['controller-promotion', 'later'], ['account-log-read', 'x', 'controller-promotion', 'y'], [...STAGES].reverse()]) {
    const steps = signupMilestones(stages).map((milestone) => milestone.step);
    expect(steps, stages.join(',')).toEqual([...steps].sort());
    expect(signupMilestones(stages).filter((milestone) => milestone.key === 'register').length).toBe(1);
  }
});

test("the library's stage list still holds the two stages the steps are placed by", () => {
  expect(STAGES).toContain('account-log-read');
  expect(STAGES[STAGES.length - 1]).toBe('controller-promotion');
});
