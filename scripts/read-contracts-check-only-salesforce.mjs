import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { cliSalesforceProvider, loadReviewedSalesforcePlan } from './deploy-salesforce-reviewed-manifest.mjs';
import { assertReviewedJobReport, reviewedCheckpointInventory, verifyReviewedOrgInventory } from './lib/salesforce-reviewed-release.mjs';
import { contracts, held, stagePins } from './lib/rapid-release/contracts-check-only-stage.mjs';

// The frozen review supplies the entire installed postimage, not just the test class.
const frozen = process.argv[2];
const output = process.argv[3];
assert.ok(frozen && output && process.argv.length === 4, 'Usage: node scripts/read-contracts-check-only-salesforce.mjs <frozen-deprecated-worktree> <output>');
const git = (...args) => execFileSync('git', args, { cwd: frozen, encoding: 'utf8' }).trim();
assert.equal(git('rev-parse', 'HEAD'), held.candidateSha);
assert.equal(git('status', '--porcelain', '--untracked-files=all'), '');
const plan = loadReviewedSalesforcePlan({ cwd: frozen, manifestPath: 'manifest/deprecated-status-recovery.xml', reviewPath: 'manifest/deprecated-status-recovery-review.json' });
assert.equal(plan.fingerprint, '2bb231fe9f95678ab67d046e2a43b53f0778cd97a653098b4f14c4cf02a3e13d');
const provider = cliSalesforceProvider({ cwd: frozen });
const stages = {};
const className = contracts.component.split(':')[1];
for (const [stage, { jobId, inventoryDigest }] of Object.entries(stagePins)) {
  const environment = fcosSalesforceEnvironment(stage);
  provider.verifyIdentity(environment);
  const report = provider.report(environment, jobId);
  const proof = assertReviewedJobReport(report, { environment, jobId, validation: true,
    expectedComponents: [contracts.component],
    testPlan: { level: 'RunSpecifiedTests', tests: [className], minimumTests: contracts.methods.length } });
  const entries = value => Array.isArray(value) ? value : value ? [value] : [];
  const components = entries(report.details?.componentSuccesses).filter(x => x.success === true && x.componentType && x.componentType !== 'Package');
  assert.deepEqual(components.map(x => `${x.componentType}:${x.fullName}`), [contracts.component]);
  const tests = entries(report.details?.runTestResult?.successes);
  assert.deepEqual(tests.map(x => `${x.name}.${x.methodName}`).sort(), contracts.methods.map(method => className + '.' + method));
  assert.equal(Number(report.numberTestsTotal), contracts.methods.length);
  const expected = reviewedCheckpointInventory(plan, { deployment: { status: 'Succeeded' } }, stage);
  assert.equal(expected.inventoryHash, inventoryDigest);
  const inventory = await verifyReviewedOrgInventory({ provider, environment, plan, expected });
  stages[stage] = { orgId: environment.orgId, jobId, reportSha256: proof.reportSha256, inventoryDigest: inventory.inventoryHash };
}
const result = { observedAt: new Date().toISOString(), stages };
writeFileSync(output, JSON.stringify(result, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
console.log(JSON.stringify(result));
