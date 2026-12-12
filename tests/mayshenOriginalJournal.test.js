import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { assertMayshenJournalPrefix, isMayshenOriginal, mayshenOriginal as a } from '../scripts/lib/rapid-release/mayshen-original-journal.mjs';
const scope={...a,reviewedFingerprint:'a'.repeat(64),convertedPackageSha256:'b'.repeat(64)};
const row=(id,event,data)=>({id,payload:{event,data}});
const checkpoint=(id,operation,outcome,job)=>row(id,'salesforce.checkpoint',{fingerprint:scope.reviewedFingerprint,stage:'devee',operation,outcome,job});
const chain=()=>{const rows=[row(8472085284,'release.prepared',{runId:a.runId,controllerSha:a.controllerSha,candidateSha:a.candidateSha,fingerprint:scope.reviewedFingerprint}),checkpoint(8472096927,'validation','pending',{}),checkpoint(8472097748,'validation','pending',{}),checkpoint(8472102180,'validation','resolved',{id:a.validationJob,packageSha256:scope.convertedPackageSha256}),checkpoint(8472112366,'deployment','pending',{}),checkpoint(a.pendingId,'deployment','pending',{id:a.deploymentJob,validationId:a.validationJob})];rows[5].payload.recordHash='a270f8c7d97bc5cedbb7c49bc8de01fdd655799689d5436263455d499909db17';return rows;};
const closure=()=>checkpoint(42,'deployment','resolved',{id:a.deploymentJob,validationId:a.validationJob});
describe('Mayshen original operation recovery',()=>{
 it('allows pending original only for closure, and requires exact resolution for successor',()=>{
  assert.equal(isMayshenOriginal(scope),true);assert.doesNotThrow(()=>assertMayshenJournalPrefix(chain(),scope));
  assert.throws(()=>assertMayshenJournalPrefix(chain(),scope,{requireClosure:true}));
  assert.doesNotThrow(()=>assertMayshenJournalPrefix([...chain(),closure()],scope,{requireClosure:true}));
  assert.throws(()=>assertMayshenJournalPrefix([...chain(),closure(),closure()],scope,{requireClosure:true}));
 });
 it('rejects changed identity, sequence, hash, jobs, and earlier independent stages',()=>{
  assert.equal(isMayshenOriginal({...scope,manifestHash:'f'.repeat(64)}),false);
  const bad=chain();bad[5].payload.data.job.id='0AfHF000007OfXV0A1';assert.throws(()=>assertMayshenJournalPrefix(bad,scope));
  const foreign=chain();foreign[1].payload.data.stage='shared_mirror';assert.throws(()=>assertMayshenJournalPrefix(foreign,scope));
  const wrong=chain();wrong[3].payload.data.job.id='0AfHF000007OgYN0A1';assert.throws(()=>assertMayshenJournalPrefix(wrong,scope));
  const hash=chain();hash[5].payload.recordHash='f'.repeat(64);assert.throws(()=>assertMayshenJournalPrefix(hash,scope));
  const seq=chain();seq[1].id++;assert.throws(()=>assertMayshenJournalPrefix(seq,scope));
 });
});
