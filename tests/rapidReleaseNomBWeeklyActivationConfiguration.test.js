import assert from 'node:assert/strict';
import test from 'node:test';
import { digest, targets } from '../scripts/lib/rapid-release/contract.mjs';
import { verifyWeeklyConfigurationEvidence as verify, weeklyEnabledKey as flag, weeklyRosterKey as roster } from '../scripts/lib/rapid-release/nom-b-weekly-activation/configuration-evidence.mjs';

const {projectId,teamId} = targets();
const fixture = () => {
  const hired = ['a','b','c'].map(ch => ch.repeat(64));
  const project = {id:projectId,accountId:teamId,autoAssignCustomDomains:false,
    nodeVersion:'24.x',framework:'vite',rootDirectory:null,buildCommand:'npm run build',installCommand:null,outputDirectory:null};
  const envRow = (id,key,target=['production'],type='encrypted') => ({id,key,target,type,updatedAt:1});
  const environment = [
    envRow('a','FCOS_ENABLE_MISSING_NOM_B_REMINDERS'),
    envRow('b','FCOS_DISABLE_EMAIL_DELIVERY'),
    envRow('c','FCOS_TRADE_FX_REPORTER_CLIENT_ID'),
    envRow('d','PREVIEW_TEST',['preview']),
  ];
  const liveDeployment = 'dpl_SimulatedNomB';
  const liveCommit = 'a'.repeat(40);
  const baseline = {project,environment,liveDeployment,liveCommit,catalogComplete:true,linkedSharedEnvironment:[]};
  const observed = structuredClone(baseline);
  observed.environment.push(envRow('f',flag),envRow('g',roster));
  const configurationDigest = digest({
    projectId,accountId:teamId,nodeVersion:'24.x',framework:'vite',
    rootDirectory:null,buildCommand:'npm run build',installCommand:null,outputDirectory:null,
    environment:environment.slice(0,3),
  });
  const plan = {liveDeployment,liveCommit,configurationDigest,approvedRosterDigest:digest(hired)};
  return {baseline,observed,plan,values:{[flag]:'true',[roster]:hired.join(',')}};
};

test('accepts the exact two production entries and returns evidence without values or roster hashes', () => {
  const sample = fixture();
  const verified = verify(sample);
  assert.deepEqual(verified.keyNames,[flag,roster]);
  assert.notEqual(verified.resultingConfigurationDigest,verified.previousConfigurationDigest);
  assert.equal(verified.verifiedRecipientCount,3);
  for (const hash of sample.values[roster].split(',')) assert.ok(!JSON.stringify(verified).includes(hash));
  sample.observed.environment.reverse();
  sample.values[roster] = sample.values[roster].split(',').reverse().join(',');
  assert.deepEqual(verify(sample),verified);
});

for (const [title, mutate] of [
  ['wrong project', s => { s.observed.project.id = 'wrong'; }],
  ['wrong team', s => { s.observed.project.accountId = 'wrong'; }],
  ['auto assignment enabled', s => { s.observed.project.autoAssignCustomDomains = true; }],
  ['project build settings changed', s => { s.observed.project.buildCommand = 'other'; }],
  ['live deployment changed', s => { s.observed.liveDeployment = 'dpl_Changed'; }],
  ['live commit changed', s => { s.observed.liveCommit = 'e'.repeat(40); }],
  ['production inventory was incomplete', s => { s.observed.catalogComplete = false; }],
  ['shared environment linked', s => { s.observed.linkedSharedEnvironment = [{}]; }],
  ['reminder row modified', s => { s.observed.environment[0].updatedAt = 2; }],
  ['global mail row removed', s => { s.observed.environment.splice(1,1); }],
  ['reporter variable rotated', s => { s.observed.environment[2].id = 'rotated'; }],
  ['unrelated preview row changed', s => { s.observed.environment[3].updatedAt = 2; }],
  ['baseline had an existing preview flag', s => { s.baseline.environment.push({id:'h',key:flag,target:['preview'],type:'encrypted',updatedAt:1}); }],
  ['duplicate provider row ID', s => { s.observed.environment[4].id = s.observed.environment[0].id; }],
  ['unexpected duplicate flag', s => { s.observed.environment.push({...s.observed.environment[4],id:'dup'}); }],
  ['weekly flag applies to Preview', s => { s.observed.environment[4].target.push('preview'); }],
  ['roster scoped to a branch', s => { s.observed.environment[5].gitBranch = 'main'; }],
  ['roster also scoped to a custom environment', s => { s.observed.environment[5].customEnvironmentIds = ['dev']; }],
  ['roster persisted as plaintext', s => { s.observed.environment[5].type = 'plain'; }],
  ['weekly flag is false', s => { s.values[flag] = 'false'; }],
  ['one unreviewed recipient', s => { s.values[roster] = s.values[roster].slice(0,-64)+'e'.repeat(64); }],
  ['two approved recipients only', s => { s.values[roster] = s.values[roster].split(',').slice(0,2).join(','); }],
  ['duplicate recipient', s => { s.values[roster] = Array(3).fill('a'.repeat(64)).join(','); }],
  ['wrong baseline digest', s => { s.plan.configurationDigest = 'b'.repeat(64); }],
]) {
  test('rejects '+title, () => {
    const sample = fixture();
    mutate(sample);
    assert.throws(() => verify(sample));
  });
}
