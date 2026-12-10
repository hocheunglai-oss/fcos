import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { prepareProformaLifecycleSource, lifecycleCandidateSha, lifecycleBaselineSha, lifecycleTestPlan, lifecycleConvertedPackageSha256 } from '../scripts/lib/rapid-release/proforma-lifecycle-source.mjs';

const hash = b => createHash('sha256').update(b).digest('hex');
test('reconstructs only the exact reviewed lifecycle package from the PDF baseline', () => {
  const directory = mkdtempSync(join(tmpdir(),'lifecycle-source-test-'));
  try {
    const result = prepareProformaLifecycleSource({cwd:process.cwd(),directory});
    assert.equal(result.candidateSha,'1cf322bdc6888bba7a5bea756e15f818bdcbf470');
    assert.equal(result.baselineSha,'a099f53aa5468fc9733af8d3ce106c7f7c64d542');
    assert.equal(result.candidateSha,lifecycleCandidateSha);
    assert.equal(result.baselineSha,lifecycleBaselineSha);
    assert.equal(result.plan.manifest.length,7);
    assert.equal(result.plan.review.components.flatMap(x=>x.files).length,20);
    assert.equal(Object.keys(result.plan.finalInventory.files).length,20);
    assert.equal(hash(readFileSync(join(directory,'package.xml'))),'8239efc2084b870694eda7fecdd34966db0bffd550845521d1caee3a020d24fb');
    assert.equal(lifecycleTestPlan.tests.length,11);
    assert.equal(lifecycleTestPlan.minimumTests,60);
    assert.equal(lifecycleConvertedPackageSha256,'103cd972d3e46eae15836a6431e7913e01981288523bfca745ca8bc6b309f4c2');
    assert.deepEqual(readdirSync(join(directory,'force-app/main/default')).sort(),['classes','lwc','triggers']);
    assert.throws(()=>prepareProformaLifecycleSource({cwd:process.cwd(),directory}),/EEXIST/);
  } finally { rmSync(directory,{recursive:true,force:true}); }
});
