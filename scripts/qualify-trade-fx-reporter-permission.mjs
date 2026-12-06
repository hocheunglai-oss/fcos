import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';

const reviewedCandidate = '8d4529ccefe9b15ddab2bcaa93c4f633555f860f';
const productionBaseline = '61b883c04f0e7699fb9f9eb4109e6fc30d3a1ead';
const reviewedFingerprint = '45b8b43d6f9ef00544e25e14023a35c493e10c2115dfd001952a64e9af2928b4';
const reviewedTree = '4a4f89b20565389be4d36b7d54fa3c25c0752217df24202cf1a2a73817df79bc';
const component = 'PermissionSet:Fcos_Trading_FX_Cash_Report_Reader';
const reviewDirectory = 'manifest/trade-fx-dedicated-cash-reporter';

export function verifyTradeFxReporterPermissionRelease({ candidateSha, reviewed }) {
  assert.equal(candidateSha, reviewedCandidate, 'Reporter permission candidate mismatch.');
  assert.equal(reviewed.fingerprint, reviewedFingerprint, 'Reporter permission review mismatch.');
  assert.equal(reviewed.binding.sourceTreeHash, reviewedTree, 'Reporter Salesforce tree mismatch.');
  assert.equal(reviewed.review.baselineCommit, productionBaseline, 'Reporter Salesforce base mismatch.');
  assert.equal(reviewed.review.nativeProjection, 'schema-free-permission-set');
  assert.deepEqual(reviewed.review.components.map(item => item.id), [component]);
  assert.deepEqual(reviewed.review.permissionSets, []);
  assert.deepEqual(reviewed.review.destructiveChanges, []);
  assert.equal(reviewed.review.bootstrap, undefined);
  assert.deepEqual(reviewed.review.testPlan, {
    level: 'RunSpecifiedTests', tests: ['FcosTradeCashValuationV2Test'], minimumTests: 10,
  });
  for (const stage of ['devee', 'qat', 'production']) {
    const inventory = reviewed.nativeInventories?.[stage];
    assert.equal(reviewed.review.nativeInventories?.[stage]?.orgId, fcosSalesforceEnvironment(stage).orgId);
    assert.deepEqual(inventory?.baseline?.absentComponents, [component]);
    assert.deepEqual(inventory?.final?.absentComponents, []);
  }
  return { candidateSha, baseSha: productionBaseline, packageFingerprint: reviewed.fingerprint,
    sourceTreeHash: reviewed.binding.sourceTreeHash, component, providerWrites: 0 };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [, , candidateDirectory] = process.argv;
  assert.ok(candidateDirectory && process.argv.length === 3, 'Pass the frozen candidate worktree.');
  const cwd = resolve(candidateDirectory);
  const { execFileSync } = await import('node:child_process');
  const { assertSalesforceProductionSettingCompatibility, loadReviewedSalesforcePlan }
    = await import('./deploy-salesforce-reviewed-manifest.mjs');
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  assert.equal(git('status', '--porcelain'), '', 'Reporter candidate worktree must be clean.');
  const manifestPath = reviewDirectory + '/reader.xml';
  const reviewPath = reviewDirectory + '/review.json';
  const reviewed = loadReviewedSalesforcePlan({ cwd, manifestPath, reviewPath });
  assertSalesforceProductionSettingCompatibility(cwd, reviewed);
  const facts = verifyTradeFxReporterPermissionRelease({ candidateSha: git('rev-parse', 'HEAD'), reviewed });
  const permissionXml = cwd + '/force-app/main/default/permissionsets/Fcos_Trading_FX_Cash_Report_Reader.permissionset-meta.xml';
  const permissionDigest = createHash('sha256').update(readFileSync(permissionXml)).digest('hex');
  console.log(JSON.stringify({ ...facts, permissionDigest }));
}
