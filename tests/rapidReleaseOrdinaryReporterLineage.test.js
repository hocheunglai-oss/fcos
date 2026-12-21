import assert from 'node:assert/strict';
import test from 'node:test';
import { createManifest, digest, targets } from '../scripts/lib/rapid-release/contract.mjs';
import { assertSmokeProof, stageRelease } from '../scripts/lib/rapid-release/engine.mjs';
import { MemoryJournal } from '../scripts/lib/rapid-release/journal.mjs';
import { DEFAULT_MODULE_INVENTORY } from '../scripts/lib/rapid-release/modules.mjs';
import { closeWeeklyConfigurationTransition } from '../scripts/lib/rapid-release/nom-b-weekly-activation/configuration-lineage.mjs';
import { deriveWeeklyIntents } from '../scripts/lib/rapid-release/nom-b-weekly-activation/operation-journal.mjs';
import {
  readStemFixedReporterPredecessor, readVerifiedReporterPredecessor,
} from '../scripts/lib/rapid-release/monthly-office-reporter-lineage.mjs';
import {
  FIXED_EXTRA_COST_RELEASE, REVIEWED_ROSTER_RELEASE, ordinaryAppReporterPaths, ordinaryAppReporterReleaseId,
  RELEASE_LIST_REPORTER_RELEASE, ROUTINE_SPEED_LIVE,
  STAFF_PAYMENT_REPORTER_PREDECESSOR, TRADE_FX_DEDICATED_REPORTER_PROFILE, tradeFxRuntimeProfileBinding,
  ELEKTRA_POST_DOLPHIN_LIVE, VARIABLE_CHARGE_PAIRED_GM_RELEASE, weeklyActivationPaths, weeklyActivationReleaseId,
  assertOutlookTermsPilotDeployment, carriesTermsPilot, tradeFxRuntimeProfileArgs, OUTLOOK_STARTUP_BASE_SOURCE, OUTLOOK_STARTUP_LIVE,
  KEN_NOM_B_WEEKLY_LIVE, KEN_NOM_B_WEEKLY_QUALIFICATION_ID, requireTradeFxRuntimeAdmission,
} from '../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs';

import {
  dashboardExpectedProfitPaths, decemberDashboardPilotRecoveryId, decemberDashboardRecoveryCandidate, decemberDashboardRecoveryId,
  outlookStartupRelease, outlookStartupScope, reviewedRoutineReporterBlobs, routineReporterReleaseId,
} from '../scripts/lib/rapid-release/routine-reporter-scope.mjs';

const { repository, account, supabaseProject } = targets();
const { reportingActorHash, reporterConfigDigest } = STAFF_PAYMENT_REPORTER_PREDECESSOR;
const publicEnvironment = {
  VITE_SUPABASE_URL: `https://${supabaseProject}.supabase.co`,
  VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_synthetic_qualification_only',
};
const refused = { code: 'ORDINARY_APP_REPORTER_PREDECESSOR_UNVERIFIED' };
const publisher = { login: 'github-actions[bot]', id: 41898282 };
const capturedAt = '2025-01-02T03:04:05Z';
const anchorReached = new Error('Exact Release List anchor reached');

function candidate(number, predecessor = ROUTINE_SPEED_LIVE) {
  const sha = number.toString(16).padStart(12, '0') + '1'.repeat(28);
  return createManifest({
    candidate: { ...RELEASE_LIST_REPORTER_RELEASE.candidate, sha, sourceDigest: digest({ sha }) },
    controllerSha: 'a'.repeat(40), releaseId: ordinaryAppReporterReleaseId(sha),
    previous: { ...predecessor }, paths: ordinaryAppReporterPaths, publicEnvironment,
    runtimeProfile: TRADE_FX_DEDICATED_REPORTER_PROFILE, reportingActorHash, reporterConfigDigest,
  });
}

function observedDeployment(manifest, deploymentId) {
  return { ...ROUTINE_SPEED_LIVE, sha: manifest.candidate.sha, deploymentId };
}

function journalEvents(manifest, deploymentId) {
  const { buildId, node } = manifest.build;
  const { sha, sourceDigest, lockDigest } = manifest.candidate;
  const manifestHash = digest(manifest);
  const artifactDigest = 'd'.repeat(64);
  const previousDeploymentId = manifest.previous.deploymentId;
  const binding = tradeFxRuntimeProfileBinding(manifest);
  const deployment = { id: deploymentId, sha, manifestHash, buildId, artifactDigest, target: 'production', ...binding };
  const operation = (phase, request, state) => {
    const operationId = `${manifest.releaseId}-${phase}`;
    return [
      [`${phase}.intent`, { operationId, requestHash: digest(request), request }],
      [`${phase}.result`, { operationId, outcome: 'applied', result: { ...deployment, state } }],
    ];
  };
  return [
    ['release.prepared', { manifest }],
    ['build.passed', { schemaVersion: 1, buildId, candidateSha: sha, sourceDigest, lockDigest, artifactDigest,
      controllerSha: manifest.controllerSha, qualityPassed: true, performancePassed: true, node }],
    ...operation('stage', { buildId, artifactDigest, candidateSha: sha, previousDeploymentId,
      target: 'production', skipDomain: true, ...binding }, 'BUILDING'),
    ['smoke.passed', { passed: true, deploymentId, buildId, login: true, restrictedAccess: true, normalRole: true,
      businessWrites: 0, modules: manifest.selection.modules, staffPaymentBinding: { deploymentId, manifestHash, httpStatus: 401 },
      normalRoleEvidence: { reads: [{ module: 'cashflow_forecast', path: '/api/functions/cashflowForecast',
        authenticated: true, status: 200, dataVerified: true }] },
      tradeFxStagedDenials: { callback: { status: 404, code: 'SALESFORCE_COMPANY_FX_UNAVAILABLE' },
        cashReport: { status: 403, code: 'FCOS_DEPLOYMENT_READ_ONLY' } },
      monthlyOffice: { downloadVerified: true, tabsVerified: true, monthlyRowsVerified: true,
        hongKongCutoffVerified: true, outlinesVerified: true } }],
    ['approval.accepted', { manifestHash, candidateSha: sha, buildId, deploymentId, previousDeploymentId,
      environment: 'fcos-production-release', reviewer: account, nativeReviewVerified: true,
      runId: 123, approvedAt: '2025-01-02T03:00:00Z' }],
    ...operation('promote', { deploymentId, previousDeploymentId, buildId }, 'READY'),
    ['live.passed', { passed: true, deploymentId, buildId, observationMs: 300000, businessWrites: 0,
      tradeFxDedicatedReporter: { actorHash: reportingActorHash, candidateSha: sha, manifestHash, deploymentId, buildId,
        signedReadVerified: true, reportReadComplete: true, permissionsReadOnlyVerified: true, businessWrites: 0 } }],
    ['release.complete', { deploymentId }],
  ];
}

function journal(manifest, events) {
  const { sha } = manifest.candidate;
  let previousHash = null;
  return events.map(([event, data], sequence) => {
    const payload = { schemaVersion: 1, kind: 'fcos_rapid_release_event', manifestHash: digest(manifest),
      releaseId: manifest.releaseId, sequence, previousHash, event, data };
    const recordHash = digest(payload);
    previousHash = recordHash;
    return { id: 100 + sequence, sha, ref: sha, task: 'fcos-release-journal', environment: 'fcos-release-journal-v1',
      creator: publisher, repository_url: `https://api.github.com/repos/${repository}`, created_at: capturedAt,
      payload: { ...payload, recordHash } };
  });
}

function githubHistory(entries) {
  const reads = [];
  return {
    reads,
    pages: async path => {
      const match = new RegExp(`^/repos/${repository}/deployments\\?environment=fcos-release-journal-v1&sha=([0-9a-f]{40})&per_page=100$`, 'u').exec(path);
      assert.ok(match, path);
      const [, sha] = match;
      reads.push(sha);
      if (sha === ROUTINE_SPEED_LIVE.sha) throw anchorReached;
      assert.ok(entries.has(sha));
      return entries.get(sha);
    },
  };
}

function shadow(github, manifest, overrides = {}) {
  const current = { ...manifest.previous, currentDeploymentId: manifest.previous.deploymentId,
    observedAt: new Date().toISOString(), ...tradeFxRuntimeProfileBinding(manifest), ...overrides };
  return readVerifiedReporterPredecessor({ github, manifest, current });
}

test('two complete ordinary predecessors reach the exact Release List anchor through stage and shadow lineage', async () => {
  const first = candidate(1);
  const second = candidate(2, observedDeployment(first, 'dpl_First'));
  const next = candidate(3, observedDeployment(second, 'dpl_Second'));
  const history = new Map([
    [first.candidate.sha, journal(first, journalEvents(first, 'dpl_First')).reverse()],
    [second.candidate.sha, journal(second, journalEvents(second, 'dpl_Second'))],
  ]);
  const expected = [second.candidate.sha, first.candidate.sha, ROUTINE_SPEED_LIVE.sha];
  const stagingGitHub = githubHistory(history);
  await assert.rejects(readStemFixedReporterPredecessor({ github: stagingGitHub, manifest: next }), error => error === anchorReached);
  assert.deepEqual(stagingGitHub.reads, expected);
  const shadowGitHub = githubHistory(history);
  await assert.rejects(shadow(shadowGitHub, next), error => error === anchorReached);
  assert.deepEqual(shadowGitHub.reads, expected);
});

test('ordinary shadow rejects stale or mismatched live evidence before any historic lookup', async () => {
  for (const overrides of [
    { observedAt: new Date(Date.now() - 121_000).toISOString() },
    { currentDeploymentId: 'dpl_Different' },
    { schemaDigest: 'f'.repeat(64) },
    { tradeFxReporterDigest: 'f'.repeat(64) },
    { tradeFxRuntimeDigest: 'f'.repeat(64) },
  ]) {
    const github = githubHistory(new Map());
    await assert.rejects(shadow(github, candidate(1), overrides), { code: 'LIVE_REPORTER_PREDECESSOR_UNVERIFIED' });
    assert.deepEqual(github.reads, []);
  }
});

test('ordinary lineage rejects incomplete, ambiguous, out-of-order and forged journal records', async () => {
  const first = candidate(1);
  const next = candidate(2, observedDeployment(first, 'dpl_First'));
  const exact = () => journal(first, journalEvents(first, 'dpl_First'));
  const completed = journalEvents(first, 'dpl_First').at(-1);
  const reversedApproval = journalEvents(first, 'dpl_First');
  reversedApproval.splice(6, 0, ...reversedApproval.splice(5, 1));
  const duplicateId = exact();
  duplicateId[1].id = duplicateId[0].id;
  const recordsToReject = [
    exact().slice(0, -1),
    [...exact(), exact().at(-1)],
    journal(first, [...journalEvents(first, 'dpl_First'), completed]),
    journal(first, reversedApproval),
    duplicateId,
    exact().map(row => row.payload.event === 'promote.result' ? { ...row, creator: { ...publisher, id: 1 } } : row),
    exact().map(row => row.payload.event === 'smoke.passed' ? { ...row, payload: { ...row.payload, previousHash: null } } : row),
  ];
  for (const records of recordsToReject) {
    const github = githubHistory(new Map([[first.candidate.sha, records]]));
    await assert.rejects(shadow(github, next), { message: /ORDINARY_APP_REPORTER_PREDECESSOR_UNVERIFIED|JOURNAL_DIGEST_INVALID/u });
    assert.deepEqual(github.reads, [first.candidate.sha]);
  }
});

test('ordinary lineage requires bound release proofs and rejects any prerequisite, termination or rollback', async () => {
  const first = candidate(1);
  const next = candidate(2, observedDeployment(first, 'dpl_First'));
  for (const [name, update, error] of [
    ['smoke.passed', smoke => { delete smoke.monthlyOffice; }, 'SMOKE_MONTHLY_OFFICE_PROOF_REQUIRED'],
    ['smoke.passed', smoke => { smoke.staffPaymentBinding.httpStatus = 200; }, 'STAFF_PAYMENT_STAGE_BINDING_UNVERIFIED'],
    ['smoke.passed', smoke => { smoke.normalRole = false; }, 'STAGED_SMOKE_INCOMPLETE'],
    ['smoke.passed', smoke => { smoke.restrictedAccess = false; }, 'STAGED_SMOKE_INCOMPLETE'],
    ['approval.accepted', approval => { approval.previousDeploymentId = 'dpl_Other'; }, 'EXACT_PRODUCTION_AUTHORIZATION_REQUIRED'],
    ['approval.accepted', approval => { approval.approvedAt = '2025-01-01T03:00:00Z'; }, 'EXACT_PRODUCTION_AUTHORIZATION_REQUIRED'],
    ['approval.accepted', approval => { approval.reviewer = 'wrong-owner'; }, 'EXACT_PRODUCTION_AUTHORIZATION_REQUIRED'],
    ['stage.result', stage => { stage.result.tradeFxReporterDigest = 'f'.repeat(64); }, refused.code],
    ['promote.intent', intent => { intent.request.previousDeploymentId = 'dpl_Other'; }, refused.code],
    ['live.passed', live => { live.tradeFxDedicatedReporter.permissionsReadOnlyVerified = false; }, refused.code],
    ['live.passed', live => { live.tradeFxDedicatedReporter.buildId = 'f'.repeat(64); }, refused.code],
    ['live.passed', live => { live.observationMs = 299999; }, refused.code],
    ['release.complete', (_, events) => { events.push(['prerequisites.passed', {}]); }, refused.code],
    ['release.complete', (_, events) => { events.push(['release.terminated', {}]); }, refused.code],
    ['release.complete', (_, events) => { events.push(['rollback.result', {}]); }, refused.code],
    ['release.complete', (_, events) => { events.push(['stage.intent', { operationId: 'unresolved' }]); }, refused.code],
  ]) {
    const events = journalEvents(first, 'dpl_First');
    update(events.find(([event]) => event === name)[1], events);
    const github = githubHistory(new Map([[first.candidate.sha, journal(first, events)]]));
    await assert.rejects(shadow(github, next), { code: error }, name);
    assert.deepEqual(github.reads, [first.candidate.sha]);
  }
});

test('a completed predecessor cannot expand the reviewed Markets source scope', async () => {
  const first = candidate(1);
  const next = candidate(2, observedDeployment(first, 'dpl_First'));
  const events = journalEvents(first, 'dpl_First');
  const changed = { ...first, paths: [...first.paths, 'api/_cashflow.js'] };
  events[0][1].manifest = changed;
  const github = githubHistory(new Map([[first.candidate.sha, journal(changed, events)]]));
  await assert.rejects(shadow(github, next), { code: 'ORDINARY_APP_REPORTER_SCOPE_INVALID' });
  assert.deepEqual(github.reads, [first.candidate.sha]);
});

test('ordinary lineage bounds traversal and rejects candidate cycles without re-reading records', async () => {
  const next = candidate(2, observedDeployment(candidate(1), 'dpl_First'));
  const cyclic = candidate(1, observedDeployment(next, 'dpl_Second'));
  const cycleGitHub = githubHistory(new Map([[cyclic.candidate.sha, journal(cyclic, journalEvents(cyclic, 'dpl_First'))]]));
  await assert.rejects(shadow(cycleGitHub, next), refused);
  assert.deepEqual(cycleGitHub.reads, [cyclic.candidate.sha]);

  const history = new Map();
  let previous = ROUTINE_SPEED_LIVE;
  for (let number = 1; number <= 65; number += 1) {
    const release = candidate(number, previous);
    const deploymentId = `dpl_Release${number}`;
    history.set(release.candidate.sha, journal(release, journalEvents(release, deploymentId)));
    previous = observedDeployment(release, deploymentId);
  }
  const longGitHub = githubHistory(history);
  await assert.rejects(shadow(longGitHub, candidate(66, previous)), refused);
  assert.equal(longGitHub.reads.length, 64);
  assert.equal(new Set(longGitHub.reads).size, 64);
});

const routinePaths = ['api/_missingNomB.js', 'tests/missingNomBBackend.test.js'];
const currentLock = REVIEWED_ROSTER_RELEASE.candidate.lockDigest;
const currentPnl = REVIEWED_ROSTER_RELEASE.previous;

function routineCandidate(number, previous = currentPnl, overrides = {}) {
  const sha = number.toString(16).padStart(12, '0') + '5'.repeat(28);
  return createManifest({
    controllerSha: 'a'.repeat(40), candidate: { sha, sourceDigest: digest({ sha }), lockDigest: currentLock },
    previous, paths: routinePaths, publicEnvironment, releaseId: routineReporterReleaseId(sha),
    runtimeProfile: TRADE_FX_DEDICATED_REPORTER_PROFILE, reportingActorHash, reporterConfigDigest, ...overrides,
  });
}

test('routine reporter admits the current schema and lock without changing historical policy', () => {
  const manifest = routineCandidate(1);
  assert.notEqual(manifest.previous.schemaDigest, ROUTINE_SPEED_LIVE.schemaDigest);
  assert.notEqual(manifest.candidate.lockDigest, RELEASE_LIST_REPORTER_RELEASE.candidate.lockDigest);
  assert.equal(manifest.selection.salesforce, false);
  assert.equal(manifest.selection.database, false);
  assert.equal(manifest.selection.normalRole, true);
  assert.equal(manifest.selection.broad, true);
  assert.deepEqual(tradeFxRuntimeProfileBinding(manifest), tradeFxRuntimeProfileBinding(candidate(2)));
  for (const overrides of [
    { paths: [...routinePaths, 'api/functions/[name].js'] },
    { paths: [...routinePaths, 'package-lock.json'] },
    { paths: [routinePaths[1]] },
    { paths: [...routinePaths, routinePaths[0]] },
    { reporterConfigDigest: 'e'.repeat(64) },
  ]) assert.throws(() => routineCandidate(1, currentPnl, overrides), /ROUTINE_APP_REPORTER_SCOPE_INVALID/u);
});

test('December Dashboard recovery binds the same candidate to the installed post-migration baseline', async () => {
  const paths = reviewedRoutineReporterBlobs['dashboard-december-reconciliation'].map(([path]) => path);
  const candidate = { ...VARIABLE_CHARGE_PAIRED_GM_RELEASE.candidate, sha: decemberDashboardRecoveryCandidate };
  const overrides = { candidate, paths, releaseId: decemberDashboardRecoveryId };
  const manifest = routineCandidate(1, ELEKTRA_POST_DOLPHIN_LIVE, overrides);
  assert.equal(manifest.selection.database, false);
  assert.equal(manifest.selection.salesforce, false);
  assert.throws(() => routineCandidate(1, { ...ELEKTRA_POST_DOLPHIN_LIVE,
    schemaDigest: VARIABLE_CHARGE_PAIRED_GM_RELEASE.previous.schemaDigest }, overrides), /DECEMBER_DASHBOARD_RECOVERY_BASELINE_INVALID/u);
  assert.throws(() => routineCandidate(1, ELEKTRA_POST_DOLPHIN_LIVE, { ...overrides,
    candidate: { ...candidate, sha: 'a'.repeat(40) } }), /DECEMBER_DASHBOARD_RECOVERY_BASELINE_INVALID|ROUTINE_APP_REPORTER_SCOPE_INVALID/u);
  const absentMigration = githubHistory(new Map([[ELEKTRA_POST_DOLPHIN_LIVE.sha, []]]));
  await assert.rejects(readStemFixedReporterPredecessor({ github: absentMigration, manifest }), refused);
  assert.deepEqual(absentMigration.reads, [ELEKTRA_POST_DOLPHIN_LIVE.sha]);
});

test('December Dashboard preserves the installed T&C pilot and refuses a stage missing either setting', () => {
  const moduleInventory = [...DEFAULT_MODULE_INVENTORY.filter(module => module.id !== 'terms_management'),
    { id: 'terms_management', path: '/terms-management' }];
  const paths = reviewedRoutineReporterBlobs['dashboard-december-reconciliation'].map(([path]) => path);
  const candidate = { ...VARIABLE_CHARGE_PAIRED_GM_RELEASE.candidate, sha: decemberDashboardRecoveryCandidate };
  const overrides = { candidate, paths, moduleInventory, releaseId: decemberDashboardPilotRecoveryId };
  const manifest = routineCandidate(1, ELEKTRA_POST_DOLPHIN_LIVE, overrides);
  assert.equal(carriesTermsPilot(manifest), true);
  const args = tradeFxRuntimeProfileArgs(manifest, digest(manifest));
  assert.ok(args.includes('FCOS_TERMS_MODE=pilot'));
  assert.ok(args.some(arg => /^FCOS_TERMS_MANAGER_SHA256=[a-f0-9]{64}$/u.test(arg)));
  const stage = { id: 'dpl_December', meta: { githubCommitSha: candidate.sha } };
  const previous = { id: manifest.previous.deploymentId };
  const keys = ['FCOS_TERMS_MODE', 'FCOS_TERMS_MANAGER_SHA256'];
  for (const deployment of [stage, previous]) {
    assert.doesNotThrow(() => assertOutlookTermsPilotDeployment(manifest, { ...deployment, env: keys }));
    for (const key of keys) assert.throws(() => assertOutlookTermsPilotDeployment(manifest, { ...deployment, env: [key] }),
      /OUTLOOK_TERMS_PILOT_DEPLOYMENT_MISMATCH/u);
  }
  const oldAttempt = routineCandidate(1, ELEKTRA_POST_DOLPHIN_LIVE, { ...overrides, releaseId: decemberDashboardRecoveryId });
  assert.equal(carriesTermsPilot(oldAttempt), false);
  assert.throws(() => routineCandidate(1, ELEKTRA_POST_DOLPHIN_LIVE,
    { ...overrides, moduleInventory: moduleInventory.filter(module => module.id !== 'terms_management') }),
  /DECEMBER_DASHBOARD_RECOVERY_BASELINE_INVALID/u);
});

test('routine lineage follows a complete v1 predecessor but rejects lock or schema mismatch before walking older releases', async () => {
  const first = routineCandidate(1);
  const deployment = 'dpl_RoutineFirst';
  const previous = { ...currentPnl, sha: first.candidate.sha, deploymentId: deployment };
  const finished = journal(first, journalEvents(first, deployment));
  const reachedPnl = new Error('Exact P&L predecessor reached');
  const graph = () => {
    const reads = [];
    return { reads, pages: async path => {
      const sha = new URL(path, 'https://api.github.com').searchParams.get('sha');
      reads.push(sha);
      if (sha === FIXED_EXTRA_COST_RELEASE.candidate.sha) throw reachedPnl;
      assert.equal(sha, first.candidate.sha);
      return finished;
    } };
  };
  const coherent = graph();
  await assert.rejects(shadow(coherent, routineCandidate(2, previous)), error => error === reachedPnl);
  assert.deepEqual(coherent.reads, [first.candidate.sha, FIXED_EXTRA_COST_RELEASE.candidate.sha]);

  const lockMismatch = graph(), second = routineCandidate(2, previous);
  const withWrongLock = routineCandidate(2, previous, { candidate: { ...second.candidate, lockDigest: 'f'.repeat(64) } });
  await assert.rejects(shadow(lockMismatch, withWrongLock), refused);
  assert.deepEqual(lockMismatch.reads, [first.candidate.sha]);

  const schemaMismatch = graph();
  await assert.rejects(shadow(schemaMismatch, routineCandidate(2, { ...previous, schemaDigest: 'e'.repeat(64) })), refused);
  assert.deepEqual(schemaMismatch.reads, [first.candidate.sha]);
});

test('Ken’s Nom B patch carries the Outlook baseline and Terms pilot into staging', async () => {
  const moduleInventory = [...DEFAULT_MODULE_INVENTORY.filter(module => module.id !== 'xero_portal'),
    { id: 'terms_management', path: '/terms-management' }];
  const candidate = { ...routineCandidate(3).candidate, lockDigest: outlookStartupRelease.candidate.lockDigest };
  const options = { candidate, moduleInventory,
    paths: reviewedRoutineReporterBlobs['nom-b-weekly-ken-ito'].map(([path]) => path) };
  const manifest = routineCandidate(3, KEN_NOM_B_WEEKLY_LIVE, options);
  assert.equal(carriesTermsPilot(manifest), true);
  assert.ok(tradeFxRuntimeProfileArgs(manifest, digest(manifest)).includes('FCOS_TERMS_MODE=pilot'));
  assert.throws(() => routineCandidate(3, OUTLOOK_STARTUP_LIVE, options), /KEN_NOM_B_WEEKLY_BASELINE_INVALID/);
  const staged = { id: 'dpl_KenFixture', meta: { githubCommitSha: candidate.sha } };
  assert.throws(() => assertOutlookTermsPilotDeployment(manifest, { ...staged, env: ['FCOS_TERMS_MODE'] }),
    /OUTLOOK_TERMS_PILOT_DEPLOYMENT_MISMATCH/);
  assert.doesNotThrow(() => assertOutlookTermsPilotDeployment(manifest, {
    ...staged, env: ['FCOS_TERMS_MODE', 'FCOS_TERMS_MANAGER_SHA256'],
  }));
  const qualificationOptions = { controllerSha: manifest.controllerSha, candidate: outlookStartupRelease.candidate,
    previous: KEN_NOM_B_WEEKLY_LIVE, publicEnvironment, paths: [], releaseId: KEN_NOM_B_WEEKLY_QUALIFICATION_ID };
  assert.throws(() => createManifest(qualificationOptions), /KEN_NOM_B_QUALIFICATION_MODULES_INVALID/);
  const qualification = createManifest({ ...qualificationOptions, moduleInventory });
  await requireTradeFxRuntimeAdmission({ manifest: qualification, phase: 'handover-qualification' });
  await assert.rejects(requireTradeFxRuntimeAdmission({ manifest: qualification, phase: 'promote' }), /QUALIFICATION_ONLY/);
});

test('later routine releases prove the new lock through the exact Startup-to-Dashboard transition', async () => {
  const moduleInventory = [...DEFAULT_MODULE_INVENTORY.filter(module => module.id !== 'xero_portal'),
    { id: 'terms_management', path: '/terms-management' }];
  const withTerms = events => {
    const smoke = events.find(([event]) => event === 'smoke.passed')[1];
    const path = '/api/functions/termsReviewList';
    smoke.normalRoleEvidence.reads.push({ module: 'terms_management', path, authenticated: true, status: 200, dataVerified: true });
    smoke.normalRoleEvidence.desktopChecks = [{ module: 'terms_management', route: '/terms-management', rendered: true,
      businessSurface: true, dataSource: path }];
    return smoke;
  };
  const dashboard = routineCandidate(1, ELEKTRA_POST_DOLPHIN_LIVE, {
    candidate: OUTLOOK_STARTUP_BASE_SOURCE, releaseId: decemberDashboardPilotRecoveryId, moduleInventory,
    paths: reviewedRoutineReporterBlobs['dashboard-december-reconciliation'].map(([path]) => path),
  });
  const startup = routineCandidate(2, OUTLOOK_STARTUP_LIVE, {
    candidate: outlookStartupRelease.candidate, releaseId: routineReporterReleaseId(outlookStartupRelease.candidate.sha),
    paths: reviewedRoutineReporterBlobs[outlookStartupScope].map(([path]) => path), moduleInventory,
  });
  const installed = { ...OUTLOOK_STARTUP_LIVE, sha: startup.candidate.sha, deploymentId: 'dpl_Startup' };
  const successor = routineCandidate(3, installed, { candidate: { ...routineCandidate(3).candidate, lockDigest: startup.candidate.lockDigest } });
  const oldEvents = journalEvents(dashboard, OUTLOOK_STARTUP_LIVE.deploymentId);
  withTerms(oldEvents).dashboardGpAxis = { currenciesVerified: 2, statesVerified: 3, axesVerified: true, seriesVerified: true, hoverVerified: true };
  const newEvents = journalEvents(startup, installed.deploymentId);
  withTerms(newEvents).outlookStartup = { pilotReceipt: 8717815809, pagesVerified: 2, filingDisabled: true,
    identityDisabled: true, originalPreviewProtected: true };
  const reachedPairedCharge = new Error('Exact paired-charge predecessor reached');
  const graph = (dashboardManifest = dashboard, startEvents = newEvents) => {
    const reads = [];
    return { reads, pages: async path => {
      const sha = new URL(path, 'https://api.github.com').searchParams.get('sha');
      reads.push(sha);
      if (sha === ELEKTRA_POST_DOLPHIN_LIVE.sha) throw reachedPairedCharge;
      if (sha === startup.candidate.sha) return journal(startup, startEvents);
      assert.equal(sha, OUTLOOK_STARTUP_LIVE.sha);
      const dashboardEvents = dashboardManifest === dashboard ? oldEvents : journalEvents(dashboardManifest, OUTLOOK_STARTUP_LIVE.deploymentId);
      return journal(dashboardManifest, dashboardEvents);
    } };
  };

  const coherent = graph();
  await assert.rejects(shadow(coherent, successor), error => error === reachedPairedCharge);
  assert.deepEqual(coherent.reads, [startup.candidate.sha, OUTLOOK_STARTUP_LIVE.sha, ELEKTRA_POST_DOLPHIN_LIVE.sha]);
  const direct = graph();
  await assert.rejects(readStemFixedReporterPredecessor({ github: direct, manifest: startup }), error => error === reachedPairedCharge);
  assert.deepEqual(direct.reads, [OUTLOOK_STARTUP_LIVE.sha, ELEKTRA_POST_DOLPHIN_LIVE.sha]);
  const oldLock = graph();
  await assert.rejects(shadow(oldLock, routineCandidate(3, installed, { candidate: { ...successor.candidate, lockDigest: dashboard.candidate.lockDigest } })), refused);
  assert.deepEqual(oldLock.reads, [startup.candidate.sha]);

  const altered = routineCandidate(1, dashboard.previous, { ...dashboard,
    candidate: { ...dashboard.candidate, sourceDigest: 'e'.repeat(64) } });
  const wrongBase = graph(altered);
  await assert.rejects(shadow(wrongBase, successor), refused);
  assert.deepEqual(wrongBase.reads, [startup.candidate.sha, OUTLOOK_STARTUP_LIVE.sha]);
  const missingEvidence = structuredClone(newEvents);
  delete missingEvidence.find(([event]) => event === 'smoke.passed')[1].outlookStartup;
  const unverified = graph(dashboard, missingEvidence);
  await assert.rejects(shadow(unverified, successor), /OUTLOOK_STARTUP_RELEASE_EVIDENCE_INVALID/u);
  assert.deepEqual(unverified.reads, [startup.candidate.sha]);
});

async function weeklyTransitionFixture() {
  const first=routineCandidate(407,ROUTINE_SPEED_LIVE);
  const liveDeployment='dpl_WordAnchor';
  const old={...first.previous,sha:first.candidate.sha,deploymentId:liveDeployment};
  const sha='e'.repeat(40);
  const manifest=routineCandidate(408,old,{releaseId:weeklyActivationReleaseId(sha),paths:weeklyActivationPaths,
    candidate:{sha,sourceDigest:digest({sha}),lockDigest:first.candidate.lockDigest}});
  const deploymentId='dpl_WeeklyActive';
  const updatedConfig='f'.repeat(64);
  const entries=journalEvents(manifest,deploymentId);
  const build=entries.find(([event])=>event==='build.passed')[1];
  const plan={runId:123,attempt:1,manifestDigest:digest(manifest),sourceCommit:sha,
    baselineDeployment:old.deploymentId,configurationDigest:old.configurationDigest,
    artifactDigest:build.artifactDigest,rosterDigest:'1'.repeat(64)};
  const planDigest=digest(plan);
  const activation={operationId:planDigest,planDigest,manifestDigest:plan.manifestDigest,runId:123,attempt:1};
  const [priorStageIntent,priorPromoteIntent]=['stage.intent','promote.intent'].map(n=>entries.find(([event])=>event===n)[1]);
  const smoke=entries.find(([event])=>event==='smoke.passed')[1];
  smoke.weeklyRuntime={deploymentId,buildId:build.buildId,scopeDigest:'2'.repeat(64),weeklyConfigurationVerified:true,
    rosterVerified:true,readOnlyVerified:true,outboundDenied:true};
  const proof={manifestDigest:activation.manifestDigest,planDigest,runId:123,attempt:1,deploymentId,buildId:build.buildId,
    artifactDigest:build.artifactDigest,previousConfigurationDigest:old.configurationDigest,resultingConfigurationDigest:updatedConfig,
    verifiedRecipientCount:3,smokeDigest:digest(smoke),runtimeSmokeDigest:digest(smoke.weeklyRuntime)};
  const live=entries.find(([event])=>event==='live.passed')[1];
  const liveProof={planDigest,manifestDigest:activation.manifestDigest,deploymentId,buildId:build.buildId,
    observationMs:live.observationMs,reporterEvidence:live.tradeFxDedicatedReporter,
    reporterProofDigest:digest(live.tradeFxDedicatedReporter),stageDigest:digest(proof)};
  const stageRequest={...priorStageIntent.request,configurationDigest:updatedConfig};
  const promoteRequest={...priorPromoteIntent.request,configurationDigest:updatedConfig,stageEvidenceDigest:digest(proof),planDigest};
  const settings=deriveWeeklyIntents(plan).flatMap((intent,i)=>[
    ['nom_b_weekly_setting.intent',intent],
    ['nom_b_weekly_setting.result',{...intent,kind:'applied',rowId:'row'+i,updatedAt:i+1,providerOperationId:'req'+i}],
  ]);
  const nativeJournal=new MemoryJournal();
  const sequence=[...entries.slice(0,2),['nom_b_weekly_activation.intent',activation],...settings,
    ['stage.intent',{...priorStageIntent,request:stageRequest,requestHash:digest(stageRequest)}],
    entries.find(([event])=>event==='stage.result'),['nom_b_weekly_stage.verified',{proof,stagedSmoke:smoke}],
    ['promote.intent',{...priorPromoteIntent,request:promoteRequest,requestHash:digest(promoteRequest)}],
    entries.find(([event])=>event==='promote.result'),
    ['nom_b_weekly_observation.verified',liveProof],['nom_b_weekly_live.verified',liveProof],
  ];
  for(const [event,data] of sequence) await nativeJournal.append(event,data);
  await closeWeeklyConfigurationTransition({manifest,plan,journal:nativeJournal,
    authorizeNativeReview:async proof=>proof,now:()=>Date.parse(capturedAt),
    readLiveCompatibility:async()=>({sha,currentDeploymentId:deploymentId,configurationDigest:updatedConfig,
      schemaDigest:old.schemaDigest,observedAt:capturedAt,...tradeFxRuntimeProfileBinding(manifest)})});
  const closed=(await nativeJournal.read()).map(({payload})=>[payload.event,payload.data]);
  const next=routineCandidate(409,{...old,sha,deploymentId,configurationDigest:updatedConfig});
  return {first,liveDeployment,manifest,next,closed,build};
}

test('the next routine release can verify one closed weekly configuration edge and continue to the earlier anchor',async()=>{
  const fixture=await weeklyTransitionFixture();
  const base=journal(fixture.first,journalEvents(fixture.first,fixture.liveDeployment));
  const history=githubHistory(new Map([
    [fixture.manifest.candidate.sha,journal(fixture.manifest,fixture.closed)],
    [fixture.first.candidate.sha,base],
  ]));
  await assert.rejects(shadow(history,fixture.next),error=>error===anchorReached);
  assert.deepEqual(history.reads,[fixture.manifest.candidate.sha,fixture.first.candidate.sha,ROUTINE_SPEED_LIVE.sha]);
  const forged=structuredClone(fixture.closed);
  forged.find(([event])=>event==='nom_b_weekly_configuration.verified')[1].configurationDigest='0'.repeat(64);
  const rejected=githubHistory(new Map([[fixture.manifest.candidate.sha,journal(fixture.manifest,forged)]]));
  await assert.rejects(shadow(rejected,fixture.next),refused);
  assert.deepEqual(rejected.reads,[fixture.manifest.candidate.sha]);
});

test('ordinary app staging refuses the typed weekly activation manifest before provider work',async()=>{
  const fixture=await weeklyTransitionFixture();
  await assert.rejects(stageRelease({manifest:fixture.manifest,build:fixture.build}),{code:'NOM_B_WEEKLY_PROTECTED_WORKFLOW_REQUIRED'});
});

test('Dashboard can follow the exact Nom B settings transition and needs its desktop receipt', async () => {
  const fixture = await weeklyTransitionFixture();
  const moduleInventory = fixture.next.moduleInventory.filter(module => module.id !== 'xero_portal');
  const dashboard = routineCandidate(409, fixture.next.previous, { paths: dashboardExpectedProfitPaths, moduleInventory });
  const history = githubHistory(new Map([
    [fixture.manifest.candidate.sha, journal(fixture.manifest, fixture.closed)],
    [fixture.first.candidate.sha, journal(fixture.first, journalEvents(fixture.first, fixture.liveDeployment))],
  ]));
  await assert.rejects(shadow(history, dashboard), error => error === anchorReached);
  assert.deepEqual(history.reads, [fixture.manifest.candidate.sha, fixture.first.candidate.sha, ROUTINE_SPEED_LIVE.sha]);
  assert.throws(() => routineCandidate(409, fixture.next.previous, {
    paths: dashboardExpectedProfitPaths,
    moduleInventory: moduleInventory.filter(module => module.id !== 'dashboard'),
  }), /DASHBOARD_CLEAR_REGISTRY_INVALID/u);

  const staged = { id: 'dpl_DashboardReceipt' };
  const smoke = journalEvents(dashboard, staged.id).find(([event]) => event === 'smoke.passed')[1];
  smoke.releaseList = { administratorReadVerified: true, releasedEvidenceVerified: true, desktopVerified: true };
  assert.throws(() => assertSmokeProof(smoke, dashboard, staged), /SMOKE_DASHBOARD_RECEIPT_INVALID/u);
  const desktop = { period: '2026-12', currenciesVerified: 2, reconciled: true, tileVerified: true,
    tooltipVerified: true, priorToggleVerified: true };
  assert.doesNotThrow(() => assertSmokeProof({ ...smoke, dashboardExpectedProfit: desktop }, dashboard, staged));
});
