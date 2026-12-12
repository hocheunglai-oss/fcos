import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { cliSalesforceProvider } from '../scripts/deploy-salesforce-reviewed-manifest.mjs';
import { lifecycleTestPlan } from '../scripts/lib/rapid-release/proforma-lifecycle-source.mjs';
import { prepareProformaLifecycleRecoverySource, correctionCandidate, correctionMirrorAfter, correctionPackageSha256 } from '../scripts/lib/rapid-release/proforma-lifecycle-recovery-source.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
test('pins both corrections to the exact candidate and keeps the 60-test plan', () => {
  assert.equal(correctionCandidate,'af536e07c7b428a1252789e0117475c09a1d186d');
  assert.equal(sha(readFileSync('config/proforma-lifecycle-recovery/InvoiceTriggerHandlerTest.cls-meta.xml')),
    'b0b6d220338d435e875c9ff0e2477ef5a7e80897db3c7529a61dbec471a943e4');
  assert.equal(sha(readFileSync('config/proforma-lifecycle-recovery/package.xml')),'e4b04f8e20920dd5a3ea401688e7380acdc67421af8ef4041e8abe0676c6dac5');
  assert.equal(lifecycleTestPlan.minimumTests,60);
  assert.equal(lifecycleTestPlan.tests.length,11);
});

test('materializes exact complete mirror and provider validation package', {skip: !process.env.FCOS_TEST_RECOVERY_MIRROR}, () => {
  const tmp=mkdtempSync(join(tmpdir(),'recovery-source-test-'));
  try {
    const result=prepareProformaLifecycleRecoverySource({cwd:process.cwd(),mirrorCheckout:process.env.FCOS_TEST_RECOVERY_MIRROR,directory:join(tmp,'out')});
    assert.deepEqual(result.changedPaths,['.fcos-salesforce-mirror.json','src/classes/FcosBuyerInvoiceValuationV2Test.cls','src/classes/InvoiceTriggerHandlerTest.cls']);
    assert.equal(result.manifest.sourceTreeHash,correctionMirrorAfter);
    assert.equal(result.manifest.files.length,1228);
    assert.equal(Object.keys(result.source.plan.finalInventory.files).length,22);
    assert.equal(result.source.plan.manifest.length,8);
    const files=join(result.source.cwd,'force-app/main/default/classes');
    assert.equal(sha(readFileSync(join(files,'FcosBuyerInvoiceValuationV2Test.cls'))),'d69ab4aaeac1da2b2eb76423ad3750b45fc2a7cb9baacf2db7985547bf7fd243');
    assert.equal(sha(readFileSync(join(files,'InvoiceTriggerHandlerTest.cls'))),'756286c06bb6c114aa90e65f7eb85675fcd82436077a94197104826ecf883a2c');
    const provider=cliSalesforceProvider({cwd:result.source.cwd});
    const prepared=provider.prepareValidation({key:'devee',alias:'fcos-devee'},result.source.plan);
    try { assert.equal(prepared.packageSha256,correctionPackageSha256); } finally { prepared.cleanup(); }
  } finally { rmSync(tmp,{recursive:true,force:true}); }
});
