import assert from 'node:assert/strict';
import test from 'node:test';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { NOM_B_BRIDGE_COMPONENTS, NOM_B_REPAIRED_SCHEMA } from '../scripts/lib/rapid-release/outlook-nom-b-schema-sandbox-plan.mjs';
import { nomBQatContinuation as pin, verifyNomBQatContinuationJournal, verifyNomBQatDiagnostic } from
  '../scripts/lib/rapid-release/outlook-nom-b-qat-continuation-evidence.mjs';

function diagnostic() {
  const authorId = '005000000000001AAA';
  const successfulComponents = [...NOM_B_BRIDGE_COMPONENTS, ...NOM_B_REPAIRED_SCHEMA.testComponents, 'ApexClass:InvoiceControllerTest']
    .map((name) => { const [componentType, fullName] = name.split(':'); return { componentType, fullName, success: true }; });
  return {
    identity: fcosSalesforceEnvironment('qat'), authorId, manifestSha256: pin.qatDiagnosticManifestSha256,
    invoiceBodySha256: pin.correctedInvoiceBody,
    report: { id: pin.qatDiagnostic, createdBy: authorId, status: 'Succeeded', success: true, done: true, checkOnly: true,
      rollbackOnError: true, numberComponentErrors: 0, numberTestErrors: 0, numberTestsCompleted: 784, numberTestsTotal: 784,
      numberComponentsTotal: successfulComponents.length, details: {
        componentSuccesses: [...successfulComponents, { componentType: '', fullName: 'package.xml' }],
        runTestResult: { successes: [{ name: 'InvoiceControllerTest', methodName: 'restrictedSalesSupportCanReadInvoiceBlockerAndCaptureOneReminder' }] },
      } },
  };
}

test('the full passing QAT diagnostic remains check-only evidence', () => {
  const evidence = diagnostic();
  evidence.report.createdBy = evidence.authorId.slice(0, 15);
  assert.deepEqual(verifyNomBQatDiagnostic(evidence), { job: pin.qatDiagnostic, testsPassed: 784, checkOnly: true,
    completedAt: undefined, admissibleForQuickDeploy: false });
});

test('refuses a changed org, author, or exact candidate bytes', () => {
  const wrongOrg = diagnostic();
  wrongOrg.identity = fcosSalesforceEnvironment('devee');
  assert.throws(() => verifyNomBQatDiagnostic(wrongOrg), /NOM_B_QAT_ACTOR_CHANGED/);
  assert.throws(() => verifyNomBQatDiagnostic({ ...diagnostic(), authorId: '005000000000002AAA' }), /NOM_B_QAT_ACTOR_CHANGED/);
  assert.throws(() => verifyNomBQatDiagnostic({ ...diagnostic(), invoiceBodySha256: '0'.repeat(64) }), /NOM_B_QAT_REVIEWED_BYTES_CHANGED/);
});

test('refuses an installed job, a substituted component, and an unproven invoice fixture', () => {
  const installed = diagnostic();
  installed.report.checkOnly = false;
  assert.throws(() => verifyNomBQatDiagnostic(installed), /NOM_B_QAT_DIAGNOSTIC_INCOMPLETE/);
  const substituted = diagnostic();
  substituted.report.details.componentSuccesses[0].fullName = 'WrongField';
  assert.throws(() => verifyNomBQatDiagnostic(substituted), /NOM_B_QAT_VALIDATED_COMPONENTS_CHANGED/);
  const unproven = diagnostic();
  unproven.report.details.runTestResult.successes = [];
  assert.throws(() => verifyNomBQatDiagnostic(unproven), /NOM_B_QAT_INVOICE_TEST_UNVERIFIED/);
});

test('a different or nonterminal predecessor cannot enter continuation', () => {
  assert.throws(() => verifyNomBQatContinuationJournal({ run: { id: pin.originalRun, run_attempt: 1, status: 'in_progress' } }),
    /NOM_B_ORIGINAL_QAT_RUN_CHANGED/);
});
