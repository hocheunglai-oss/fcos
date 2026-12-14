import assert from 'node:assert/strict';
import { digest, targets } from '../contract.mjs';

export const weeklyEnabledKey = 'FCOS_ENABLE_MISSING_NOM_B_WEEKLY';
export const weeklyRosterKey = 'FCOS_NOM_B_WEEKLY_RECIPIENT_HASHES';
const weeklyKeys = new Set([weeklyEnabledKey, weeklyRosterKey]);
const hashPattern = /^[a-f0-9]{64}$/u;

function inventory(snapshot, pins) {
  assert.equal(snapshot.catalogComplete, true);
  assert.deepEqual(snapshot.linkedSharedEnvironment, []);
  assert.deepEqual([snapshot.project.id, snapshot.project.accountId, snapshot.project.autoAssignCustomDomains],
    [pins.projectId, pins.teamId, false]);
  assert.ok(Array.isArray(snapshot.environment));
  const ids = new Set();
  for (const row of snapshot.environment) {
    assert.ok(typeof row.id === 'string' && row.id.length > 0 && !ids.has(row.id));
    assert.ok(typeof row.key === 'string' && row.key.length > 0);
    assert.ok(Number.isSafeInteger(row.updatedAt) && row.updatedAt > 0);
    assert.ok(typeof row.type === 'string' && Array.isArray(row.target) && row.target.length > 0);
    assert.equal(new Set(row.target).size, row.target.length);
    ids.add(row.id);
  }
  return snapshot.environment;
}

function productionConfiguration(project, rows) {
  return {
    projectId: project.id,
    accountId: project.accountId,
    nodeVersion: project.nodeVersion,
    framework: project.framework,
    rootDirectory: project.rootDirectory,
    buildCommand: project.buildCommand,
    installCommand: project.installCommand,
    outputDirectory: project.outputDirectory,
    environment: rows.filter(row => row.target.includes('production')).map(({id, key, updatedAt, type, target}) =>
      ({id, key, updatedAt, type, target: [...target].sort()})).sort((a,b) => a.id.localeCompare(b.id)),
  };
}

function environmentScope(rows) {
  return rows.map(({id, key, updatedAt, type, target, gitBranch, customEnvironmentIds}) =>
    ({id, key, updatedAt, type, target:[...target].sort(), gitBranch:gitBranch ?? null,
      customEnvironmentIds:[...(customEnvironmentIds ?? [])].sort()})).sort((a,b) => a.id.localeCompare(b.id));
}

export function verifyWeeklyVariableValue(key, value, approvedRosterDigest) {
  assert.ok(weeklyKeys.has(key));
  assert.match(approvedRosterDigest, hashPattern);
  assert.equal(typeof value, 'string');
  if (key === weeklyEnabledKey) {
    assert.equal(value, 'true');
    return 0;
  }
  const hashes = value.split(',');
  assert.equal(value.length, 3 * 64 + 2);
  assert.ok(hashes.every(hash => hashPattern.test(hash)) && new Set(hashes).size === 3);
  assert.equal(digest([...hashes].sort()), approvedRosterDigest);
  return hashes.length;
}

// Validates trusted, complete provider observations. It supplies no release authority.
function verifyConfiguration({baseline, observed, values, plan}, requireComplete, promoted) {
  const pins = targets();
  const before = inventory(baseline, pins);
  const after = inventory(observed, pins);
  assert.match(plan.approvedRosterDigest, hashPattern);
  assert.match(plan.configurationDigest, hashPattern);
  assert.match(plan.liveDeployment, /^dpl_[A-Za-z0-9]+$/u);
  assert.match(plan.liveCommit, /^[a-f0-9]{40}$/u);
  assert.deepEqual([baseline.liveDeployment,baseline.liveCommit],[plan.liveDeployment,plan.liveCommit]);
  assert.deepEqual([observed.liveDeployment,observed.liveCommit],
    promoted ? [promoted.deploymentId,promoted.commit] : [plan.liveDeployment,plan.liveCommit]);

  assert.ok(!before.some(row => weeklyKeys.has(row.key)));
  const additions = after.filter(row => weeklyKeys.has(row.key));
  const keys = additions.map(row => row.key).sort();
  assert.deepEqual(keys, [...new Set(keys)]);
  assert.ok(!keys.includes(weeklyEnabledKey) || keys.includes(weeklyRosterKey));
  if (requireComplete) assert.deepEqual(keys, [...weeklyKeys].sort());
  assert.ok(additions.every(row => row.type === 'encrypted' && row.target.length === 1
    && row.target[0] === 'production' && !row.gitBranch && !row.customEnvironmentIds?.length));
  const retained = after.filter(row => !weeklyKeys.has(row.key));
  assert.deepEqual(environmentScope(retained), environmentScope(before));

  const baselineConfig = productionConfiguration(baseline.project, before);
  assert.equal(digest(baselineConfig), plan.configurationDigest);
  assert.deepEqual(productionConfiguration(observed.project, retained), baselineConfig);
  assert.deepEqual(Object.keys(values).sort(), keys);
  let verifiedRecipientCount = 0;
  for (const key of keys) {
    verifiedRecipientCount += verifyWeeklyVariableValue(key, values[key], plan.approvedRosterDigest);
  }

  return {
    previousConfigurationDigest: plan.configurationDigest,
    resultingConfigurationDigest: digest(productionConfiguration(observed.project, after)),
    keyNames: keys,
    verifiedRecipientCount,
  };
}

export function verifyWeeklyConfigurationEvidence(evidence) {
  return verifyConfiguration(evidence, true);
}

export function verifyWeeklyConfigurationProgress(evidence) {
  return verifyConfiguration(evidence, false);
}

export function verifyWeeklyConfigurationAfterPromotion(evidence, promoted) {
  assert.match(promoted.deploymentId,/^dpl_[A-Za-z0-9]+$/u);
  assert.match(promoted.commit,/^[a-f0-9]{40}$/u);
  assert.notEqual(promoted.deploymentId,evidence.plan.liveDeployment);
  return verifyConfiguration(evidence,true,promoted);
}
