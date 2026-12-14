import assert from 'node:assert/strict';
import { digest } from '../contract.mjs';
import { assertBuildReceipt } from '../engine.mjs';
import { verifyWeeklyConfigurationProgress, verifyWeeklyVariableValue, weeklyEnabledKey, weeklyRosterKey } from './configuration-evidence.mjs';
import { deriveWeeklyIntents, nextWeeklyOperation } from './operation-journal.mjs';

const activationIntent = 'nom_b_weekly_activation.intent';
const settingsIntent = 'nom_b_weekly_setting.intent';
const settingsResult = 'nom_b_weekly_setting.result';

function activationState(chain, entry) {
  const events = chain.map(record => record.payload);
  const parents = events.filter(row => row.event === activationIntent);
  assert.ok(parents.length <= 1);
  if (parents.length) assert.deepEqual(parents[0].data,entry);
  assert.ok(!events.some(row=>row.event === 'nom_b_weekly_activation.result' || row.event === 'release.terminated'));
  const steps = events.filter(row => [settingsIntent,settingsResult].includes(row.event));
  assert.ok(!steps.length || parents.length === 1 && events.indexOf(parents[0]) < events.indexOf(steps[0]));
  return { opened:parents.length === 1, steps:steps.map(row=>row.data) };
}

async function appendOnce(journal, chain, event, data) {
  const previousHash = chain.at(-1)?.payload.recordHash ?? null;
  let failure;
  try { await journal.append(event,data,{expectedPreviousHash:previousHash}); }
  catch (error) { failure = error; }
  const proof = await journal.read();
  const written = proof[chain.length]?.payload;
  if (proof.length !== chain.length+1 || written?.event !== event || written.previousHash !== previousHash
    || digest(written.data) !== digest(data)) {
    throw failure || new Error('NOM_B_WEEKLY_JOURNAL_APPEND_UNVERIFIED');
  }
  return proof;
}

// The protected caller supplies an exclusive native staging transition and fresh
// verified provider adapters. This phase returns before staging or promotion.
export async function executeWeeklySettings({plan,manifest,build,baseline,privateValues,journal,withExclusiveTransition,
  authorizeNativeReview,readConfiguration,readOriginalOperation,createOnlySetting}) {
  const [rosterStep,flagStep] = deriveWeeklyIntents(plan);
  const manifestDigest = digest(manifest);
  assert.deepEqual([manifestDigest,manifest.candidate.sha,manifest.previous.deploymentId,manifest.previous.configurationDigest],
    [plan.manifestDigest,plan.sourceCommit,plan.baselineDeployment,plan.configurationDigest]);
  assertBuildReceipt(build,manifest);
  assert.equal(build.artifactDigest,plan.artifactDigest);
  assert.deepEqual([manifest.selection.salesforce,manifest.selection.database,manifest.selection.normalRole,
    manifest.selection.broad,manifest.prerequisites],[false,false,true,true,null]);
  const planDigest = digest(plan);
  const approved = {runId:plan.runId,attempt:1,manifestDigest,planDigest,decision:'approved'};
  const entry = {operationId:planDigest,planDigest,manifestDigest,runId:plan.runId,attempt:1};
  const configurationPlan = {liveCommit:manifest.previous.sha,liveDeployment:plan.baselineDeployment,
    configurationDigest:plan.configurationDigest,approvedRosterDigest:plan.rosterDigest};
  const values = Object.freeze({[weeklyRosterKey]:privateValues[weeklyRosterKey],[weeklyEnabledKey]:privateValues[weeklyEnabledKey]});
  assert.deepEqual(Object.keys(privateValues).sort(),Object.keys(values).sort());
  for (const [key,value] of Object.entries(values)) verifyWeeklyVariableValue(key,value,plan.rosterDigest);

  return withExclusiveTransition(async () => {
    async function authorize() {
      assert.deepEqual(await authorizeNativeReview(approved),approved);
      await journal.assertNoUnresolvedOtherRelease();
    }
    async function readProgress() {
      const {observed,values:actualValues} = await readConfiguration();
      const proof = verifyWeeklyConfigurationProgress({baseline,observed,values:actualValues,plan:configurationPlan});
      const rows = observed.environment.filter(row=>proof.keyNames.includes(row.key))
        .map(({key,id,updatedAt})=>({key,id,updatedAt,scopeVerified:true,expectedValueVerified:true}));
      return {proof,rows};
    }

    await authorize();
    let chain = await journal.read();
    const prepared = {manifest};
    if (!chain.length) chain = await appendOnce(journal,chain,'release.prepared',prepared);
    const first = chain[0].payload;
    assert.equal(first.event,'release.prepared');
    assert.equal(digest(first.data),digest(prepared));
    if (chain.length===1) chain = await appendOnce(journal,chain,'build.passed',build);
    const quality = chain[1].payload;
    assert.equal(quality.event,'build.passed');
    assert.equal(digest(quality.data),digest(build));
    let progress = await readProgress();
    if (!activationState(chain,entry).opened) {
      assert.equal(progress.rows.length,0,'NOM_B_WEEKLY_CONFIGURATION_ALREADY_CHANGED');
      chain = await appendOnce(journal,chain,activationIntent,entry);
    }
    for (const step of [rosterStep,flagStep]) {
      const {steps} = activationState(chain,entry);
      const next = nextWeeklyOperation({plan,records:steps,observedRows:progress.rows});
      if (steps.some(row=>row.kind === 'applied' && row.operationId === step.operationId)) continue;
      if (next.action === 'record-intent') {
        assert.deepEqual(next.intent,step);
        await authorize();
        chain = await appendOnce(journal,chain,settingsIntent,step);
      } else {
        assert.equal(next.action,'read-original-operation');
        assert.equal(next.operationId,step.operationId);
      }
      const saved = chain.find(record=>record.payload.event === settingsIntent
        && record.payload.data.operationId === step.operationId);
      const recordedAt = Date.parse(saved?.created_at);
      assert.ok(Number.isFinite(recordedAt) && recordedAt <= Date.now(),'NOM_B_WEEKLY_NATIVE_INTENT_TIME_INVALID');
      const operation = {intent:step,recordedAt};
      if (next.action === 'record-intent') {
        await authorize();
        try { await createOnlySetting({...operation,value:values[step.key]}); }
        catch { /* A submitted request can only be resolved by native original-operation evidence. */ }
      }
      const operationProof = await readOriginalOperation(operation);
      progress = await readProgress();
      const disposition = nextWeeklyOperation({plan,records:activationState(chain,entry).steps,
        observedRows:progress.rows,operationProof});
      if (disposition.action !== 'record-result') return {state:disposition.action,operationId:step.operationId};
      chain = await appendOnce(journal,chain,settingsResult,disposition.result);
    }
    const {proof,rows} = await readProgress();
    assert.equal(nextWeeklyOperation({plan,records:activationState(chain,entry).steps,observedRows:rows}).action,
      'verify-complete-configuration');
    return {state:'settings_verified',planDigest,configuration:proof};
  });
}
