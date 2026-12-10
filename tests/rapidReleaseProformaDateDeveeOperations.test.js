import assert from 'node:assert/strict';
import test from 'node:test';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { prepareProformaDateDevee } from '../scripts/lib/rapid-release/proforma-date-devee-operations.mjs';

const validationId = '0AfHF000007O9J40AK';
const deploymentId = '0AfHF000007O91K0AS';
const submittedAt = '2026-12-10T06:00:00.000Z';
const component = 'LightningComponentBundle:fcbInvoiceForm';
const hash = 'a'.repeat(64);
const testedClass = 'FcosBuyerInvoiceValuationV2Test';

function nativeReport(id) {
    const checkOnly = id === validationId;
    return {
        id, status: 'Succeeded', done: true, success: true, checkOnly, rollbackOnError: true,
        numberComponentErrors: 0, numberComponentsDeployed: 1, numberComponentsTotal: 1,
        numberTestErrors: 0, numberTestsTotal: checkOnly ? 6 : 0, numberTestsCompleted: checkOnly ? 6 : 0,
        createdDate: submittedAt, completedDate: submittedAt,
        details: {
            componentSuccesses: [{ componentType: 'LightningComponentBundle', fullName: 'fcbInvoiceForm', deleted: false, success: true }],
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
            assert.equal(stage, 'devee');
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
        journal, provider, environment: fcosSalesforceEnvironment('devee'), fingerprint: hash,
        plan: { manifest: [component], binding: { testPlan: { level: 'RunSpecifiedTests', tests: [testedClass], minimumTests: 6 } } },
        assertOwner: () => hash, readBundle: phase => { actions.push(phase); return hash; },
        now: () => new Date(submittedAt),
    };
    return { args, actions, receipts };
}

test('durably records each provider intent before submitting and observes the installed bundle', async () => {
    const { args, actions } = fixture();
    const proof = await prepareProformaDateDevee(args);
    assert.equal(proof.validationJob, validationId);
    assert.equal(proof.deploymentJob, deploymentId);
    assert.deepEqual(actions, ['identity', 'before', 'validation:submitting', 'validate', 'validation:Submitted',
        'validation:Succeeded', 'before', 'deployment:submitting', 'deploy', 'deployment:Submitted', 'after', 'deployment:Succeeded']);
});

test('refuses to repeat a submission when the journal has intent without a provider ID', async () => {
    const { args, actions, receipts } = fixture();
    receipts.set('validation', { stage: 'devee', operation: 'validation', outcome: 'pending', job: { id: null } });
    await assert.rejects(prepareProformaDateDevee(args), /PROFORMA_DATE_ORIGINAL_OPERATION_UNKNOWN/);
    assert.deepEqual(actions, []);
});

test('reconciles the existing owned deploy rather than recreating the validation or deployment', async () => {
    const { args, actions, receipts } = fixture();
    receipts.set('validation', { stage: 'devee', operation: 'validation', outcome: 'resolved',
        job: { id: validationId, validationId: null, submittedAt, packageSha256: hash } });
    receipts.set('deployment', { stage: 'devee', operation: 'deployment', outcome: 'pending',
        job: { id: deploymentId, validationId, submittedAt } });
    await prepareProformaDateDevee(args);
    assert.deepEqual(actions, ['identity', 'after', 'deployment:Succeeded']);
});

test('refuses another org, and refuses extra metadata before submitting Quick Deploy', async () => {
    const { args, actions } = fixture();
    await assert.rejects(prepareProformaDateDevee({ ...args, environment: fcosSalesforceEnvironment('qat') }),
        /PROFORMA_DATE_NON_DEVEE_OPERATION_REFUSED/);
    assert.deepEqual(actions, []);
    args.provider.report = (_, id) => {
        const report = nativeReport(id);
        report.details.componentSuccesses.push({ componentType: 'ApexClass', fullName: 'Unexpected', success: true });
        return report;
    };
    await assert.rejects(prepareProformaDateDevee(args), /PROFORMA_DATE_NATIVE_SCOPE_CHANGED/);
    assert.equal(actions.includes('deploy'), false);
});
