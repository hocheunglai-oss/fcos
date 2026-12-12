import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expectedManifest, sourceInventory } from '../../sync-salesforce-shared-repository.mjs';
import { readReviewedInventory } from '../salesforce-reviewed-release.mjs';
import { canonical, digest, requireCondition as check } from './contract.mjs';
import { lifecycleTestPlan, prepareProformaLifecycleSource } from './proforma-lifecycle-source.mjs';

export const correctionCandidate = 'af536e07c7b428a1252789e0117475c09a1d186d';
export const correctionPackageSha256 = 'd8e9f5b192eca498deb4e4ca8718c0abebac7a478933d4dd8f27a4cbae55b08d';
export const correctionMirrorBefore = '5d93519a0a818b1f681d25c8a7608492823ae9f54c5a849927ab0effe47b76dd';
export const correctionMirrorAfter = '30811fdb55b6337ae2ec56b904ce4f653b37f51d2153f29421815f6a079d4e0b';
export const correctionValidationJob = '0AfHF000007OWPJ0A4';
export const correctionMirrorCommit = 'ddd06ab4fdc79cb4e0f43d2f0a96d35226aaa0be';
const hashes = Object.freeze({
  'InvoiceTriggerHandlerTest.cls-meta.xml':'b0b6d220338d435e875c9ff0e2477ef5a7e80897db3c7529a61dbec471a943e4',
  'package.xml':'e4b04f8e20920dd5a3ea401688e7380acdc67421af8ef4041e8abe0676c6dac5',
});
const inputs = new URL('../../../config/proforma-lifecycle-recovery/', import.meta.url);
const corrections = Object.freeze({
  'FcosBuyerInvoiceValuationV2Test.cls': 'd69ab4aaeac1da2b2eb76423ad3750b45fc2a7cb9baacf2db7985547bf7fd243',
  'InvoiceTriggerHandlerTest.cls': '756286c06bb6c114aa90e65f7eb85675fcd82436077a94197104826ecf883a2c',
});
const bodies=Object.keys(corrections);
const error = 'PROFORMA_LIFECYCLE_RECOVERY_SOURCE_CHANGED';

function correctTestBody(name, body) {
  if(name==='InvoiceTriggerHandlerTest.cls') {
    return body.replace('TestDataFactory.prepareDataForNominationConfirmationFlow();     ',
      'FcosBuyerInvoiceForeignV2Fixtures.prepareNominationConfirmationStem();');
  }
  return body.replaceAll(/(Is_Purchase_CSV_Exported__c FROM STEM_(?:Line_Item|Extra_Cost)__c WHERE STEM__c=:stemId) ORDER BY Id/gu,
    '$1 WITH SYSTEM_MODE ORDER BY Id');
}

export function prepareProformaLifecycleRecoverySource({ cwd, mirrorCheckout, directory }) {
  const input = Object.fromEntries(Object.entries(hashes).map(([name, sha]) => {
    const bytes = readFileSync(new URL(name, inputs));
    check(digest(bytes) === sha && !bytes.includes(Buffer.from('\r')) && Buffer.from(bytes.toString('utf8')).equals(bytes), error);
    return [name, bytes];
  }));
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, GIT_NO_REPLACE_OBJECTS: '1' };
  const git = (...args) => execFileSync('git', args, {cwd:mirrorCheckout,env,stdio:['ignore','pipe','pipe'],maxBuffer:64<<20});
  const recorded = JSON.parse(git('show', correctionMirrorCommit + ':.fcos-salesforce-mirror.json'));
  const paths = recorded.files;
  check(recorded.sourceTreeHash === correctionMirrorBefore && Array.isArray(paths) && paths.length === 1228 && new Set(paths).size === paths.length, error);
  const entries = new Set(git('ls-tree','-rz',correctionMirrorCommit,'--','src/').toString().split('\0')
    .filter(row => /^100644 blob [a-f0-9]{40}\tsrc\//u.test(row)).map(row => row.split('\t')[1].slice(4)));
  check(paths.every(path => typeof path === 'string' && path.split('/').every(part => part && part !== '.' && part !== '..') && entries.has(path)), error);
  mkdirSync(directory);
  const baselineRoot = join(directory,'pre'), metadataRoot = join(directory,'post'), archive = join(directory,'archive');
  mkdirSync(baselineRoot); mkdirSync(archive);
  execFileSync('tar',['-xf','-','-C',archive,...paths.map(p=>'src/'+p)],{input:git('archive','--format=tar',correctionMirrorCommit,'src'),stdio:['pipe','ignore','pipe'],maxBuffer:64<<20});
  for (const path of paths) { const target=join(baselineRoot,path); mkdirSync(dirname(target),{recursive:true}); cpSync(join(archive,'src',path),target,{errorOnExist:true}); }
  const baseline = sourceInventory(baselineRoot);
  check(canonical(expectedManifest(baseline)) === canonical(recorded),error);
  cpSync(baselineRoot,metadataRoot,{recursive:true,errorOnExist:true});
  const source = prepareProformaLifecycleSource({cwd,directory:join(directory,'package')});
  const root = join(source.cwd,'force-app/main/default');
  for (const name of bodies) {
    const path='classes/'+name;
    check(paths.includes(path),error);
    const prior=readFileSync(join(baselineRoot,path),'utf8');
    if(name==='FcosBuyerInvoiceValuationV2Test.cls')check(prior===readFileSync(join(root,path),'utf8'),error);
    const next=Buffer.from(correctTestBody(name,prior));
    check(digest(next)===corrections[name],error);
    writeFileSync(join(root,path),next);
    writeFileSync(join(metadataRoot,path),next);
  }
  const descriptor='classes/InvoiceTriggerHandlerTest.cls-meta.xml';
  check(paths.includes(descriptor) && input['InvoiceTriggerHandlerTest.cls-meta.xml'].equals(readFileSync(join(baselineRoot,descriptor))),error);
  writeFileSync(join(root,descriptor),input['InvoiceTriggerHandlerTest.cls-meta.xml'],{flag:'wx'});
  writeFileSync(join(source.cwd,'package.xml'),input['package.xml']);
  const finalInventory=readReviewedInventory(root);
  check(Object.keys(finalInventory.files).length === 22 && lifecycleTestPlan.minimumTests === 60 && lifecycleTestPlan.tests.length === 11,error);
  const manifest = [...source.plan.manifest,'ApexClass:InvoiceTriggerHandlerTest'];
  const components = [...source.plan.review.components,{id:'ApexClass:InvoiceTriggerHandlerTest',files:['classes/InvoiceTriggerHandlerTest.cls',descriptor]}];
  source.plan = {...source.plan,manifest,review:{components},binding:{manifestSha256:hashes['package.xml'],testPlan:lifecycleTestPlan},finalInventory};
  source.candidateSha = correctionCandidate;
  source.planFingerprint = digest({ candidate: correctionCandidate, inputs: { ...hashes, ...corrections }, manifest, testPlan: lifecycleTestPlan, convertedPackageSha256: correctionPackageSha256, mirrorBefore: correctionMirrorBefore, mirrorAfter: correctionMirrorAfter });
  const post=sourceInventory(metadataRoot);
  check(post.sourceTreeHash === correctionMirrorAfter && canonical(post.files) === canonical(baseline.files),error);
  return {source,baselineRoot,metadataRoot,changedPaths:['.fcos-salesforce-mirror.json',...bodies.map(n=>'src/classes/'+n).sort()],manifest:expectedManifest(post)};
}
