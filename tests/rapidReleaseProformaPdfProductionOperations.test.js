import assert from 'node:assert/strict';
import test from 'node:test';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { prepareProformaPdfProduction } from '../scripts/lib/rapid-release/proforma-pdf-production-operations.mjs';
import { components } from '../scripts/lib/rapid-release/proforma-pdf-promotion-source.mjs';

const validationId = '0AfHF000007O9J40AK';
const deploymentId = '0AfHF000007O91K0AS';
const submittedAt = '2026-12-10T06:00:00.000Z';
const manifest = components.map(item => item.id);
const hash = 'a'.repeat(64);
const testedClass = 'FcosBuyerInvoiceValuationV2Test';

function nativeReport(id) {
    const checkOnly = id === validationId;
    return {
        id, status: 'Succeeded', done: true, success: true, checkOnly, rollbackOnError: true,
        numberComponentErrors: 0, numberComponentsDeployed: 14, numberComponentsTotal: 14,
        numberTestErrors: 0, numberTestsTotal: checkOnly ? 6 : 0, numberTestsCompleted: checkOnly ? 6 : 0,
        createdDate: submittedAt, completedDate: submittedAt,
        details: {
            componentSuccesses: manifest.map(id => { const [componentType, fullName] = id.split(':'); return { componentType, fullName, deleted: false, success: true }; }),
            runTestResult: { successes: [{ name: testedClass }], codeCoverageWarnings: [] },
        },
    };
}

function fixture() {
    const actions = [];
    const receipts = new Map();
    const journal = {
        readSalesforceCheckpoints: async () => [...receipts.values()],
        async checkpoint({ stage, operation, record }) {
            actions.push(operation + ':' + record.status);
            assert.equal(stage, 'production');
            receipts.set(operation, { stage, operation, outcome: record.status === 'Succeeded' ? 'resolved' : 'pending',
                job: { id: record.jobId, validationId: record.validationJobId, submittedAt: record.submittedAt,
                    ...(record.packageSha256 && { packageSha256: record.packageSha256 }) } });
        },
    };
    const provider = {
        verifyIdentity: () => actions.push('identity'),
        prepareValidation: () => ({
            packageSha256: hash,
            submit: () => {
                assert.equal(receipts.get('validation').job.id, null);
                actions.push('validate');
                return { id: validationId };
            },
            cleanup() {},
        }),
        report: (_, id) => nativeReport(id),
        deploy: (_, original) => {
            assert.equal(original, validationId);
            assert.equal(receipts.get('validation').outcome, 'resolved');
            assert.equal(receipts.get('deployment').job.id, null);
            actions.push('deploy');
            return { id: deploymentId };
        },
    };
    const args = {
        journal, provider, environment: fcosSalesforceEnvironment('production'), fingerprint: hash, beforeDigest: hash, qatReceipt: { packageSha256: hash, installedDigest: hash },
        plan: { manifest, binding: { testPlan: { level: 'RunSpecifiedTests', tests: [testedClass], minimumTests: 6 } } },
        assertOwner: () => hash, readInventory: phase => { actions.push(phase); return hash; },
        now: () => new Date(submittedAt),
    };
    return { args, actions, receipts };
}

test('durably records each provider intent before submitting and observes the installed bundle', async () => {
    const { args, actions } = fixture();
    const proof = await prepareProformaPdfProduction(args);
    assert.equal(proof.validationJob, validationId);
    assert.equal(proof.deploymentJob, deploymentId);
    assert.deepEqual(actions, ['identity', 'before', 'validation:submitting', 'validate', 'validation:Submitted',
        'validation:Succeeded', 'before', 'deployment:submitting', 'deploy', 'deployment:Submitted', 'after', 'deployment:Succeeded']);
});

test('refuses to repeat a submission when the journal has intent without a provider ID', async () => {
    const { args, actions, receipts } = fixture();
    receipts.set('validation', { stage: 'production', operation: 'validation', outcome: 'pending', job: { id: null } });
    await assert.rejects(prepareProformaPdfProduction(args), /PROFORMA_PDF_ORIGINAL_OPERATION_UNKNOWN/);
    assert.deepEqual(actions, []);
});

test('reconciles the existing owned deploy rather than recreating the validation or deployment', async () => {
    const { args, actions, receipts } = fixture();
    receipts.set('validation', { stage: 'production', operation: 'validation', outcome: 'resolved',
        job: { id: validationId, validationId: null, submittedAt, packageSha256: hash } });
    receipts.set('deployment', { stage: 'production', operation: 'deployment', outcome: 'pending',
        job: { id: deploymentId, validationId, submittedAt } });
    await prepareProformaPdfProduction(args);
    assert.deepEqual(actions, ['identity', 'after', 'deployment:Succeeded']);
});

test('refuses another org, and refuses extra metadata before submitting Quick Deploy', async () => {
    const { args, actions } = fixture();
    await assert.rejects(prepareProformaPdfProduction({ ...args, environment: fcosSalesforceEnvironment('qat') }),
        /PROFORMA_PDF_NON_PRODUCTION_OPERATION_REFUSED/);
    assert.deepEqual(actions, []);
    args.provider.report = (_, id) => {
        const report = nativeReport(id);
        report.details.componentSuccesses.push({ componentType: 'ApexClass', fullName: 'Unexpected', success: true });
        return report;
    };
    await assert.rejects(prepareProformaPdfProduction(args), /PROFORMA_PDF_NATIVE_SCOPE_CHANGED/);
    assert.equal(actions.includes('deploy'), false);
});


test('rejects partial, deleted, duplicate, or malformed component reports', async () => {
    for (const mutate of [
        r => r.details.componentSuccesses.pop(),
        r => { r.details.componentSuccesses[0].deleted = true; },
        r => { r.details.componentSuccesses[0] = r.details.componentSuccesses[1]; },
        r => { r.details.componentSuccesses.push(null); },
    ]) {
        const { args, actions } = fixture();
        args.provider.report = (_, id) => { const r = nativeReport(id); mutate(r); return r; };
        await assert.rejects(prepareProformaPdfProduction(args));
        assert.equal(actions.includes('deploy'), false);
    }
});

test('unknown submission acknowledgement is not retried', async () => {
    const { args, actions } = fixture();
    args.provider.prepareValidation = () => ({ packageSha256: hash, submit: () => { actions.push('validate'); throw Error('connection lost'); }, cleanup() {} });
    await assert.rejects(prepareProformaPdfProduction(args), /connection lost/);
    await assert.rejects(prepareProformaPdfProduction(args), /PROFORMA_PDF_ORIGINAL_OPERATION_UNKNOWN/);
    assert.equal(actions.filter(a => a === 'validate').length, 1);
});

 test('refuses mismatched QAT package before recording intent and cleans up', async () => {
    const { args, actions } = fixture();
    let cleaned = false;
    args.provider.prepareValidation = () => ({ packageSha256: 'b'.repeat(64), cleanup: () => { cleaned = true; }, submit: () => assert.fail('submitted') });
    await assert.rejects(prepareProformaPdfProduction(args), /PROFORMA_PDF_CONVERTED_PACKAGE_MISMATCH/);
    assert.equal(cleaned, true);
    assert.equal(actions.includes('validation:submitting'), false);
 });

 test('refuses changed preimage and incorrect postimage', async () => {
    const first = fixture();
    first.args.readInventory = () => 'b'.repeat(64);
    await assert.rejects(prepareProformaPdfProduction(first.args), /PROFORMA_PDF_NATIVE_PREIMAGE_REQUIRED/);
    assert.equal(first.actions.includes('validate'), false);
    const second = fixture();
    second.args.readInventory = phase => phase === 'before' ? hash : 'b'.repeat(64);
    await assert.rejects(prepareProformaPdfProduction(second.args), /PROFORMA_PDF_NATIVE_POSTIMAGE_REQUIRED/);
    assert.equal(second.receipts.get('deployment').outcome, 'pending');
 });

 test('rejects resumed validation bound to a different converted package', async () => {
    const { args, receipts, actions } = fixture();
    receipts.set('validation', { stage: 'production', operation: 'validation', outcome: 'resolved',
      job: { id: validationId, validationId: null, submittedAt, packageSha256: 'b'.repeat(64) } });
    await assert.rejects(prepareProformaPdfProduction(args), /PROFORMA_PDF_ORIGINAL_OPERATION_UNKNOWN/);
    assert.equal(actions.includes('deploy'), false);
 });
