import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { parseReviewedPackage } from '../scripts/lib/salesforce-reviewed-release.mjs';
import { prepareScopedStemPackage, verifyScopedStemJob } from '../scripts/lib/rapid-release/stem-fixed-scoped-bundle.mjs';

test('STEM recovery materializes the reviewed four-resource bundle and no layouts', () => {
  const directory = mkdtempSync(join(tmpdir(), 'fcos-scoped-stem-package-test-'));
  try {
    const sourceRoot = join(directory, 'candidate');
    const destination = join(directory, 'package');
    const bundlePath = join(sourceRoot, 'lwc', 'fcbStemExtraCosts');
    mkdirSync(bundlePath, { recursive: true });
    for (const extension of ['.css', '.html', '.js', '.js-meta.xml']) {
      writeFileSync(join(bundlePath, 'fcbStemExtraCosts' + extension), 'Source ' + extension + '\n');
    }
    mkdirSync(join(sourceRoot, 'layouts'));
    writeFileSync(join(sourceRoot, 'layouts', 'Payment__c-Payment Layout.layout-meta.xml'), 'Excluded');
    const plan = prepareScopedStemPackage({ sourceRoot, directory: destination });
    const members = parseReviewedPackage(readFileSync(join(destination, plan.manifestPath), 'utf8'));
    assert.deepEqual(members, ['LightningComponentBundle:fcbStemExtraCosts']);
    assert.equal(Object.keys(plan.finalInventory.files).length, 4);
    for (const path of Object.keys(plan.finalInventory.files)) {
      assert.match(path, /^lwc\/fcbStemExtraCosts\/fcbStemExtraCosts\.(?:css|html|js|js-meta\.xml)$/u);
      assert.deepEqual(readFileSync(join(destination, 'force-app/main/default', path)), readFileSync(join(sourceRoot, path)));
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('STEM recovery rejects a successful native report that includes any layout', () => {
  const jobId = '0AfBh000006qPzmKAE';
  const report = {
    id: jobId, status: 'Succeeded', done: true, success: true, checkOnly: true, rollbackOnError: true,
    createdDate: '2026-12-09T07:03:53.000Z', completedDate: '2026-12-09T07:04:01.000Z',
    numberComponentsTotal: 1, numberComponentsDeployed: 1, numberComponentErrors: 0,
    numberTestsTotal: 1, numberTestsCompleted: 1, numberTestErrors: 0,
    details: {
      componentSuccesses: [
        { componentType: 'LightningComponentBundle', fullName: 'fcbStemExtraCosts', success: true },
        { componentType: '', fullName: 'package.xml', success: true },
      ],
      runTestResult: { successes: [{
        name: 'FcosTradeCurrencyExtraCostControllerTest', methodName: 'exposesOnlyParentCanonicalSideAndOwnNativeAmounts',
      }] },
    },
  };
  const context = { environment: { key: 'qat', label: 'QAT' }, jobId, validation: true };
  assert.ok(verifyScopedStemJob(report, context).apexTestProof);
  report.details.componentSuccesses.push({ componentType: 'Layout', fullName: 'Payment__c-Payment Layout', success: true });
  assert.throws(() => verifyScopedStemJob(report, context), /SCOPED_JOB_COMPONENTS_CHANGED/u);
});
