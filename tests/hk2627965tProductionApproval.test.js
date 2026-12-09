import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { exactApprovalComment, verifyProductionDecision } from '../scripts/release-hk2627965t-production.mjs';

function approvedRun(){
  const scopeDigest='b'.repeat(64), revision='c'.repeat(40), runId=123, owner=265701760;
  const environment={id:23178773471,name:'fcos-production-release'};
  const run={id:runId,repository:{id:1278654816},head_sha:revision,head_branch:'main',run_attempt:1,actor:{id:owner},
    triggering_actor:{id:owner},path:'.github/workflows/fcos-hk2627965t-production.yml',event:'workflow_dispatch',
    status:'in_progress',display_title:'FCOS HK2627965T Salesforce Production '+scopeDigest,created_at:'2026-12-09T11:00:00Z'};
  const jobs={total_count:2,jobs:[{name:'qualify',run_id:runId,run_attempt:1,status:'completed',conclusion:'success'},
    {name:'go-live',run_id:runId,run_attempt:1,status:'in_progress'}]};
  const reviews=[{environments:[environment],state:'approved',user:{id:owner},comment:exactApprovalComment(scopeDigest)}];
  const gate={...environment,can_admins_bypass:false,deployment_branch_policy:{protected_branches:true},
    protection_rules:[{type:'required_reviewers',reviewers:[{reviewer:{id:owner}}]}]};
  return {run,jobs,reviews,gate,runId,revision,scopeDigest,now:Date.parse('2026-12-09T11:05:00Z')};
}

test('native Production approval must bind the exact reviewed scope and current workflow',()=>{
  assert.match(verifyProductionDecision(approvedRun()),/^[a-f0-9]{64}$/u);
  for(const edit of [
    input=>{input.reviews[0].comment='Approve';},
    input=>{input.reviews[0].user.id=99;},
    input=>{input.run.run_attempt=2;},
    input=>{input.run.path='.github/workflows/fcos-hk2627965t-sandbox.yml';},
    input=>{input.jobs.jobs[0].conclusion='failure';},
    input=>{input.gate.can_admins_bypass=true;},
    input=>{input.now+=86400000;},
  ]){
    const input=approvedRun(); edit(input);
    assert.throws(()=>verifyProductionDecision(input),/PROFORMA_PRODUCTION_/u);
  }
});

test('qualification has no provider credentials and Production uses the serialized protected gate',()=>{
  const source=readFileSync('.github/workflows/fcos-hk2627965t-production.yml','utf8');
  const [preflight,protectedJob]=source.split('  go-live:');
  assert.match(preflight,/group: fcos-production-release/u);
  assert.match(preflight,/github\.ref_protected/u);
  assert.doesNotMatch(preflight,/secrets\.|deployments: write/u);
  assert.match(protectedJob,/needs: qualify/u);
  assert.match(protectedJob,/environment: fcos-production-release/u);
  assert.doesNotMatch(protectedJob,/SALESFORCE_DEVEE|SALESFORCE_QAT|VERCEL_TOKEN|SUPABASE_ACCESS_TOKEN/u);
});
