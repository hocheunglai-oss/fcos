import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { liveSha } from '../scripts/lib/rapid-release/proforma-date-devee-source.mjs';
import { readLifecyclePromotionPrerequisite } from '../scripts/lib/rapid-release/proforma-lifecycle-promotion-source.mjs';

test('QAT refuses to run without the native DEVEE desktop receipt', async () => {
  const noProviderRead = () => assert.fail('No provider read should occur for a missing receipt');
  await assert.rejects(readLifecyclePromotionPrerequisite({ candidateSha: liveSha, read: noProviderRead }, 0),
    /PROFORMA_LIFECYCLE_DESKTOP_TARGET_CHANGED/u);
  const entry = new URL('../scripts/release-proforma-lifecycle-qat.mjs', import.meta.url);
  const result = spawnSync(process.execPath, [entry.pathname, '--journal-preflight'], {
    encoding: 'utf8', env: { PATH: process.env.PATH, HOME: process.env.HOME },
  });
  assert.equal(result.status, 1);
  assert.equal(result.stderr.trim(), 'PROFORMA_LIFECYCLE_QAT_DESKTOP_RECEIPT_REQUIRED');
});

test('QAT has a separate sandbox gate and never receives Salesforce Production credentials', () => {
  const workflow = readFileSync(new URL('../.github/workflows/fcos-proforma-lifecycle-qat.yml', import.meta.url), 'utf8');
  const [preflight, qat] = workflow.split('\n  qat:\n');
  assert.ok(qat);
  assert.match(preflight, /FCOS_PROFORMA_LIFECYCLE_DESKTOP_RECEIPT/);
  assert.doesNotMatch(preflight, /secrets\./u);
  assert.match(qat, /FCOS_RAPID_SALESFORCE_DEVEE_PRIVATE_KEY/u);
  assert.match(qat, /FCOS_RAPID_SALESFORCE_QAT_PRIVATE_KEY/u);
  assert.doesNotMatch(qat, /FCOS_RAPID_SALESFORCE_PRODUCTION_|FCOS_RAPID_SUPABASE_ACCESS_TOKEN/u);
  const runner = readFileSync(new URL('../scripts/release-proforma-lifecycle-qat.mjs', import.meta.url), 'utf8');
  assert.match(runner, /assertDeveeJobs\(provider, devee, review.devee, source.plan\)/u);
  assert.match(runner, /provider, environment: qat, plan: source.plan/u);
  assert.ok(runner.indexOf("inventory(devee, 'after')") < runner.indexOf('await publishSalesforceMetadataMirror'));
  assert.ok(runner.indexOf('await publishSalesforceMetadataMirror') < runner.indexOf('await applyExactReviewedMetadata'));
  assert.doesNotMatch(runner, /fcosSalesforceEnvironment\('production'\)/u);
});
