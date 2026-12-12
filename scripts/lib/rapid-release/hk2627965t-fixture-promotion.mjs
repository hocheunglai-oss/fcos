import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { assertReviewedJobReport } from '../salesforce-reviewed-release.mjs';
import { digest, isDigest, isSha, requireCondition as check } from './contract.mjs';
import { fixtureCandidate, fixtureDeveeScope, fixtureQatScope, fixtureSourceHash, fixtureValidationJob } from './hk2627965t-fixture-source.mjs';
import { candidate as originalCandidate, fingerprint as originalFingerprint,
  scope as originalScope, sourceHash as originalSourceHash } from './hk2627965t-source.mjs';
import { pendingOperations } from './journal.mjs';

const apex = 'FcosBuyerInvoiceValuationV2Test';
const testMethods = Object.freeze([
  'intentBindsExactInvoiceScopeAndPresentation',
  'invalidSelectionsFailBeforeReview',
  'issuedInvoiceSupportsReadOnlyActualPaymentDateAllocationReview',
  'ordinaryUsdProformaLinksToTheNormalFinalInvoice',
  'recordsLegacyUsdWithEurChargeAndAttachesReviewedPdf',
  'reviewsUsdWithoutWritesThenRecordsAndReplaysExactly',
]);
const original = Object.freeze({
  mirrorReceiptId: 8410718081,
  qatIntentId: 8410722003,
  qatSubmissionId: 8410723615,
  qatValidationId: '0AfBh000006qXfeKAE',
  qatCompletedAt: '2026-12-09T13:25:04.000Z',
  deveeDeploymentId: '0AfHF000007Nw480AC',
});
const reviewed = {
  candidate: fixtureCandidate,
  parent: originalCandidate,
  sourceHash: fixtureSourceHash,
  deveeValidationId: fixtureValidationJob,
  deveeValidationCompletedAt: '2026-12-09T13:41:45.000Z',
  deveeComponents: Object.freeze([...fixtureDeveeScope]),
  qatComponents: Object.freeze([...fixtureQatScope].sort()),
  testMethods,
  testPlan: Object.freeze({ level: 'RunSpecifiedTests', tests: Object.freeze([apex]), minimumTests: testMethods.length }),
  originalMirror: Object.freeze({ pullRequest: 9, commit: '32a8806009c9c18dc39c98811437e43ab9cff90f' }),
};

export const fixturePromotion = Object.freeze({ ...reviewed, fingerprint: digest({ originalFingerprint, ...original, ...reviewed }) });

const nativeJobId = id => /^0Af[A-Za-z0-9]{15}$/u.test(id || '');
const receiptId = id => /^[1-9][0-9]{0,15}$/u.test(String(id)) && Number.isSafeInteger(Number(id));
const asList = value => [value ?? []].flat();
const sameMembers = (actual, expected) => actual.length === expected.length && new Set(actual).size === actual.length
  && actual.every(value => expected.includes(value));
const readTime = value => new Date(value).toISOString();
const permittedPending = new Set(['devee:deployment', 'shared_mirror:publication', 'qat:validation', 'qat:deployment']);

function assertComponentScope(report, components) {
  const entries = asList(report.details?.componentSuccesses).filter(entry =>
    !(entry.componentType === '' && entry.fullName === 'package.xml'));
  check(Number(report.numberComponentsTotal) === components.length && Number(report.numberComponentsDeployed) === components.length
    && entries.every(entry => entry.success === true && entry.deleted !== true)
    && sameMembers(entries.map(entry => `${entry.componentType}:${entry.fullName}`), components),
  'PROFORMA_FIXTURE_NATIVE_SCOPE_CHANGED');
}

function assertRequiredTests(report, outcome) {
  const rows = asList(report.details?.runTestResult?.[outcome]);
  check(Number(report.numberTestsTotal) === testMethods.length && rows.every(row => row.name === apex)
    && sameMembers(rows.map(row => row.methodName), testMethods), 'PROFORMA_FIXTURE_NATIVE_TESTS_CHANGED');
  return rows;
}

function assertSuccess(report, stage, id, components, quickValidation) {
  const validation = !quickValidation;
  const proof = assertReviewedJobReport(report, { environment: fcosSalesforceEnvironment(stage), jobId: id,
    validation, testPlan: fixturePromotion.testPlan, expectedComponents: components, quickValidation });
  assertComponentScope(report, components);
  if (validation || Number(report.numberTestsTotal) > 0) assertRequiredTests(report, 'successes');
  return proof;
}

function terminalFailedValidation(report, id) {
  return report?.id === id && report.status === 'Failed' && report.done === true && report.success === false
    && report.checkOnly === true && report.rollbackOnError === true;
}

function assertSubmissionTiming(report, job, now) {
  const createdAt = Date.parse(report?.createdDate);
  const completedAt = Date.parse(report?.completedDate);
  check(createdAt >= Date.parse(job.submittedAt) - 30_000 && completedAt >= createdAt
    && completedAt <= now().getTime() + 30_000, 'PROFORMA_FIXTURE_NATIVE_JOB_TIMING_CHANGED');
}

function findOriginalRecords(records) {
  const get = id => records.find(row => row.id === id && row.payload?.event === 'salesforce.checkpoint');
  const oldMirror = get(original.mirrorReceiptId);
  const intent = get(original.qatIntentId);
  const submitted = get(original.qatSubmissionId);
  const checkValidationRecord = (row, id) => {
    const data = row?.payload.data;
    return data?.fingerprint === originalFingerprint && data.stage === 'qat' && data.operation === 'validation'
      && data.outcome === 'pending' && data.job?.id === id && data.job.validationId === null && isDigest(data.job.packageSha256);
  };
  check(oldMirror?.payload.data.fingerprint === originalFingerprint && oldMirror.payload.data.stage === 'shared_mirror'
    && oldMirror.payload.data.operation === 'publication' && oldMirror.payload.data.outcome === 'resolved'
    && oldMirror.payload.data.mirror?.commit === reviewed.originalMirror.commit
    && oldMirror.payload.data.mirror?.pullRequest === reviewed.originalMirror.pullRequest
    && checkValidationRecord(intent, null) && checkValidationRecord(submitted, original.qatValidationId)
    && oldMirror.payload.sequence < intent.payload.sequence && intent.payload.sequence < submitted.payload.sequence
    && intent.payload.data.job.packageSha256 === submitted.payload.data.job.packageSha256
    && intent.payload.data.job.submittedAt === submitted.payload.data.job.submittedAt,
  'PROFORMA_FIXTURE_ORIGINAL_QAT_CHECKPOINT_CHANGED');
  const last = records.filter(row => row.payload?.event === 'salesforce.checkpoint'
    && row.payload.data.fingerprint === originalFingerprint && row.payload.data.stage === 'qat'
    && row.payload.data.operation === 'validation').at(-1);
  check(last.id === submitted.id || (last.payload.data.outcome === 'resolved'
    && last.payload.data.job?.id === original.qatValidationId && last.payload.data.job.validationId === null
    && last.payload.data.job.submittedAt === submitted.payload.data.job.submittedAt
    && last.payload.data.job.packageSha256 === submitted.payload.data.job.packageSha256),
  'PROFORMA_FIXTURE_ORIGINAL_QAT_CHECKPOINT_CHANGED');
  return { submission: submitted.payload.data.job, resolved: last.id !== submitted.id };
}

function assertOriginalQatFailure(report, submission) {
  check(terminalFailedValidation(report, original.qatValidationId) && readTime(report.completedDate) === original.qatCompletedAt
    && Date.parse(report.createdDate) >= Date.parse(submission.submittedAt) - 30_000
    && Date.parse(report.createdDate) <= Date.parse(report.completedDate)
    && Number(report.numberComponentErrors) === 0 && Number(report.numberTestErrors) === testMethods.length,
  'PROFORMA_FIXTURE_ORIGINAL_QAT_REPORT_CHANGED');
  assertComponentScope(report, [originalScope]);
  const failures = assertRequiredTests(report, 'failures');
  check(failures.every(row => /^Class\.MovementCompanyQueueable\.getUploadToken: line [0-9]+, column [0-9]+/u.test(row.stackTrace || '')),
    'PROFORMA_FIXTURE_ORIGINAL_QAT_REPORT_CHANGED');
}

function assertMirror(proof, expectedHead, sourceTreeHash, sourceDeploymentJobId) {
  check(proof?.commit === expectedHead.commit && proof.pullRequest?.number === expectedHead.pullRequest
    && proof.pullRequest.headRefOid === expectedHead.commit && proof.sourceTreeHash === sourceTreeHash
    && proof.sourceDeploymentJobId === sourceDeploymentJobId, 'PROFORMA_FIXTURE_MIRROR_READBACK_CHANGED');
  return proof;
}

/** The protected caller verifies the active owner, fixture receipt and exact source before entering this sequence. */
export async function runProformaFixturePromotion({ journal, assertOwner, assertSource, native, mirror, runId, revision,
  deveeReceiptId, desktopReceiptId, now = () => new Date() }) {
  const { candidate, fingerprint, sourceHash, deveeValidationId, deveeComponents, qatComponents, originalMirror } = fixturePromotion;
  check(receiptId(runId) && isSha(revision) && receiptId(deveeReceiptId) && receiptId(desktopReceiptId),
    'PROFORMA_FIXTURE_EXECUTION_INVALID');
  const records = await journal.read();
  const originalQat = findOriginalRecords(records);
  check(!records.some(row => row.payload.event === 'release.complete' || row.payload.data?.stage === 'production')
    && pendingOperations(records).every(({ event, data }) => event === 'salesforce.checkpoint'
    && (data.fingerprint === fingerprint && permittedPending.has(`${data.stage}:${data.operation}`)
      || data.fingerprint === originalFingerprint && data.stage === 'qat' && data.operation === 'validation'
      && data.job?.id === original.qatValidationId)), 'PROFORMA_FIXTURE_EARLIER_OPERATION_UNRESOLVED');

  async function owner() {
    await assertSource();
    const proof = await assertOwner();
    check(isDigest(proof), 'PROFORMA_FIXTURE_OWNER_REQUIRED');
    return proof;
  }

  const save = (stage, operation, record) => journal.checkpoint({ fingerprint, stage, operation, record });
  const checkpoint = async (stage, operation) => (await journal.readSalesforceCheckpoints(fingerprint))
    .find(row => row.stage === stage && row.operation === operation);

  await native.verifyIdentity('qat');
  const failedReport = await native.report('qat', original.qatValidationId, { allowFailed: true });
  assertOriginalQatFailure(failedReport, originalQat.submission);
  if (!originalQat.resolved) {
    await owner();
    await journal.checkpoint({ fingerprint: originalFingerprint, stage: 'qat', operation: 'validation', record: {
      status: 'Failed', jobId: original.qatValidationId, validationJobId: null,
      submittedAt: originalQat.submission.submittedAt, packageSha256: originalQat.submission.packageSha256,
      originalIntentId: original.qatIntentId, originalSubmissionId: original.qatSubmissionId, reportDigest: digest(failedReport),
    } });
  }

  // A saved job with no returned native ID can only be reconciled from the original provider request.
  async function submit(stage, operation, previous, request, { validationJobId = null, packageSha256 } = {}) {
    if (previous) {
      check(nativeJobId(previous.job?.id) && previous.job.validationId === validationJobId
        && (operation !== 'validation' || isDigest(previous.job.packageSha256)),
      'PROFORMA_FIXTURE_ORIGINAL_JOB_READBACK_REQUIRED');
      return { ...previous.job, outcome: previous.outcome };
    }
    const ownerDigest = await owner();
    const intent = { jobId: null, validationJobId, submittedAt: now().toISOString(), ownerDigest,
      ...(packageSha256 ? { packageSha256 } : {}) };
    await save(stage, operation, { ...intent, status: 'submitting' });
    const job = await request();
    check(nativeJobId(job?.id), 'PROFORMA_FIXTURE_ORIGINAL_JOB_READBACK_REQUIRED');
    await save(stage, operation, { ...intent, jobId: job.id, status: 'Submitted' });
    return { id: job.id, validationId: validationJobId, submittedAt: intent.submittedAt, packageSha256 };
  }

  async function readInstalled(stage, checkpointName) {
    const installed = await native.readInstalled(stage, checkpointName);
    check(isDigest(installed), 'PROFORMA_FIXTURE_NATIVE_READBACK_REQUIRED');
    return installed;
  }

  async function quickDeploy(stage, validation, components) {
    const previous = await checkpoint(stage, 'deployment');
    if (!previous) await readInstalled(stage, 'before');
    const deployment = await submit(stage, 'deployment', previous,
      () => native.deploy(stage, validation.id), { validationJobId: validation.id });
    const report = await native.report(stage, deployment.id);
    assertSubmissionTiming(report, deployment, now);
    const proof = assertSuccess(report, stage, deployment.id, components, validation);
    const installedDigest = await readInstalled(stage, 'after');
    if (deployment.outcome !== 'resolved') {
      await owner();
      await save(stage, 'deployment', { jobId: deployment.id, validationJobId: validation.id, status: 'Succeeded',
        submittedAt: deployment.submittedAt, reportDigest: proof.reportSha256, installedDigest });
    }
    return { validationJob: validation.id, deploymentJob: deployment.id, installedDigest };
  }

  await native.verifyIdentity('devee');
  const deveeReport = await native.report('devee', deveeValidationId);
  const deveeProof = assertSuccess(deveeReport, 'devee', deveeValidationId, deveeComponents);
  const deveeSubmittedAt = readTime(deveeReport.createdDate);
  check(readTime(deveeProof.completedAt) === reviewed.deveeValidationCompletedAt
    && Date.parse(deveeSubmittedAt) <= Date.parse(deveeProof.completedAt), 'PROFORMA_FIXTURE_DEVEE_VALIDATION_CHANGED');
  const existingDevee = await checkpoint('devee', 'validation');
  if (existingDevee) {
    check(existingDevee.outcome === 'resolved' && existingDevee.job?.id === deveeValidationId
      && existingDevee.job.validationId === null && existingDevee.job.submittedAt === deveeSubmittedAt,
    'PROFORMA_FIXTURE_DEVEE_VALIDATION_CHANGED');
  } else {
    await owner();
    await save('devee', 'validation', { jobId: deveeValidationId, validationJobId: null, status: 'Succeeded',
      submittedAt: deveeSubmittedAt, reportDigest: deveeProof.reportSha256, adopted: true, candidate, sourceHash });
  }
  const devee = await quickDeploy('devee', { id: deveeValidationId, report: deveeReport }, deveeComponents);

  const verifyRevisedMirror = async head => assertMirror(await mirror.check('revised', head, devee.deploymentJob),
    head, sourceHash, devee.deploymentJob);
  async function promoteMirror() {
    const previous = await checkpoint('shared_mirror', 'publication');
    if (previous?.outcome === 'resolved') {
      check(previous.mirror?.pullRequest === originalMirror.pullRequest && isSha(previous.mirror.commit),
        'PROFORMA_FIXTURE_MIRROR_READBACK_CHANGED');
      return verifyRevisedMirror(previous.mirror);
    }

    let head;
    if (previous) {
      check(previous.outcome === 'pending' && typeof mirror.recover === 'function', 'PROFORMA_FIXTURE_ORIGINAL_MIRROR_READBACK_REQUIRED');
      head = await mirror.recover(previous);
    } else {
      assertMirror(await mirror.check('original', originalMirror, original.deveeDeploymentId),
        originalMirror, originalSourceHash, original.deveeDeploymentId);
      const ownerDigest = await owner();
      await save('shared_mirror', 'publication', { status: 'submitting', ownerDigest, expectedHead: originalMirror.commit,
        deveeDeploymentJob: devee.deploymentJob });
      const result = await mirror.publish(originalMirror, devee);
      check(result?.changed === true, 'PROFORMA_FIXTURE_ORIGINAL_MIRROR_READBACK_REQUIRED');
      head = { pullRequest: result.pullRequestNumber, commit: result.commit };
    }
    check(head?.pullRequest === originalMirror.pullRequest && isSha(head.commit) && head.commit !== originalMirror.commit,
      'PROFORMA_FIXTURE_MIRROR_READBACK_CHANGED');
    const result = await verifyRevisedMirror(head);
    await owner();
    await save('shared_mirror', 'publication', { status: 'Succeeded', result });
    return result;
  }

  const mirrored = await promoteMirror();
  let validation;
  const previousValidation = await checkpoint('qat', 'validation');
  if (previousValidation) {
    validation = await submit('qat', 'validation', previousValidation);
  } else {
    await native.verifyIdentity('qat');
    await readInstalled('qat', 'before');
    await assertSource();
    const prepared = await native.prepareQatValidation();
    try {
      check(isDigest(prepared?.packageSha256), 'PROFORMA_FIXTURE_QAT_PACKAGE_INVALID');
      validation = await submit('qat', 'validation', null, () => prepared.submit(), { packageSha256: prepared.packageSha256 });
    } finally {
      await prepared.cleanup();
    }
  }
  const qatReport = await native.report('qat', validation.id, { allowFailed: true });
  assertSubmissionTiming(qatReport, validation, now);
  if (terminalFailedValidation(qatReport, validation.id)) {
    if (validation.outcome !== 'resolved') {
      await owner();
      await save('qat', 'validation', { jobId: validation.id, validationJobId: null, status: 'Failed',
        submittedAt: validation.submittedAt, packageSha256: validation.packageSha256, reportDigest: digest(qatReport) });
    }
    check(false, 'PROFORMA_FIXTURE_QAT_VALIDATION_FAILED');
  }
  const qatProof = assertSuccess(qatReport, 'qat', validation.id, qatComponents);
  if (validation.outcome !== 'resolved') {
    await owner();
    await save('qat', 'validation', { jobId: validation.id, validationJobId: null, status: 'Succeeded',
      submittedAt: validation.submittedAt, packageSha256: validation.packageSha256, reportDigest: qatProof.reportSha256 });
  }

  const qat = await quickDeploy('qat', { id: validation.id, report: qatReport }, qatComponents);
  const mirrorCommit = mirrored.commit;
  await verifyRevisedMirror({ pullRequest: originalMirror.pullRequest, commit: mirrorCommit });
  check(await readInstalled('devee', 'after') === devee.installedDigest, 'PROFORMA_FIXTURE_DEVEE_READBACK_CHANGED');
  const ownerDigest = await owner();
  const receipt = await journal.append('release.complete', { runId: Number(runId), revision, candidate, sourceHash, fingerprint,
    ownerDigest, deveeReceiptId: Number(deveeReceiptId), desktopReceiptId: Number(desktopReceiptId),
    mirrorCommit, devee, qat, productionWrites: 0 });
  return { receiptId: receipt.id, mirrorCommit, devee, qat };
}
