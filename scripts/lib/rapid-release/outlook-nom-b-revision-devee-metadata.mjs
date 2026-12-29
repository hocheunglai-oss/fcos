import { nomBRevisionRetry } from './outlook-nom-b-revision-retry.mjs';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { digest, requireCondition as check } from './contract.mjs';
import {
  nomBRevisionDeveeAdmission as scope, verifyNomBRevisionDeveeFullRestore, verifyNomBRevisionDeveeInstall, verifyNomBRevisionRetryInstallReport,
} from './outlook-nom-b-revision-devee-admission.mjs';

const prefix = 'outlook_devee_rollback_metadata';
const phases = ['install', 'remove-validation', 'remove'];
const jobId = /^0Af[A-Za-z0-9]{15}$/u;
const same = (left, right) => digest(left) === digest(right);

export const nomBRevisionDeveePlanHash = digest({ scope, retry: nomBRevisionRetry });

function recordsFor(chain, phase) {
  return chain.filter(row => row.payload.data.operationId === nomBRevisionDeveePlanHash + ':' + phase);
}

function assertDeployReport(report, { id, validationId, startedAt }) {
  const finished = Date.parse(report?.completedDate);
  check(report?.id === id && id !== validationId && report.status === 'Succeeded'
    && report.done === true && report.success === true && report.checkOnly === false
    && report.rollbackOnError === true && Number(report.numberComponentErrors) === 0
    && Number(report.numberTestErrors) === 0 && Date.parse(report.createdDate) >= Date.parse(startedAt) - 30_000
    && finished >= Date.parse(report.createdDate), 'NOM_B_REVISION_DEVEE_DEPLOYMENT_UNVERIFIED');
  if (report.validationId !== undefined) {
    check(report.validationId === validationId, 'NOM_B_REVISION_DEVEE_VALIDATION_LINK_CHANGED');
  }
}

function assertExpectedImages(observed, expectInstalled) {
  check(same(observed, expectInstalled ? scope.postimages : scope.preimages), 'NOM_B_REVISION_DEVEE_IMAGES_CHANGED');
}

export async function advanceNomBRevisionDeveeMetadata({
  phase, journal, provider, readAdmission, assertOwner, assertPilotCleared, restoreArchive, ownerReceiptId, now = Date.now,
}) {
  check(phases.includes(phase) && typeof assertOwner === 'function' && Buffer.isBuffer(restoreArchive)
    && digest(restoreArchive) === scope.restoreArchive
    && Number.isSafeInteger(ownerReceiptId) && ownerReceiptId > nomBRevisionRetry.predecessorReceipt, 'NOM_B_REVISION_DEVEE_OPERATION_REFUSED');
  const planHash = nomBRevisionDeveePlanHash;
  async function authorize() {
    const owner = await assertOwner({ planHash, phase });
    check(owner?.receiptId === ownerReceiptId && owner.planHash === planHash
      && owner.orgId === fcosSalesforceEnvironment('devee').orgId, 'NOM_B_REVISION_DEVEE_OWNER_CHANGED');
  }
  await authorize();
  const chain = await journal.read();
  const position = phases.indexOf(phase);
  const binding = { planHash, operationId: planHash + ':' + phase, kind: phase, ownerReceiptId };
  const selection = recordsFor(chain, phase);
  check(selection.length <= 3 && selection.every((row, index) => row.payload.event ===
    prefix + ['.intent', '.submitted', '.result'][index] && Object.entries(binding).every(([key, value]) =>
    row.payload.data[key] === value)), 'NOM_B_REVISION_DEVEE_JOURNAL_CHANGED');
  const [intent, submitted, finished] = selection.map(row => row.payload.data);
  const upstream = phases.slice(0, position).map(prior => {
    const rows = recordsFor(chain, prior);
    check(rows.length === 3 && rows.every((row, index) => row.payload.event === prefix + ['.intent', '.submitted', '.result'][index]
      && row.payload.data.kind === prior && row.payload.data.planHash === planHash
      && row.payload.data.ownerReceiptId === ownerReceiptId)
      && jobId.test(rows[1].payload.data.jobId) && rows[2].payload.data.jobId === rows[1].payload.data.jobId
      && rows[2].payload.data.outcome === 'verified', 'NOM_B_REVISION_DEVEE_PREREQUISITE_MISSING');
    return rows;
  });
  const installedAt = upstream[0]?.[2]?.payload?.data?.completedAt;
  const validationId = phase === 'remove' ? upstream[1][2].payload.data.jobId : null;
  const archiveBinding = phase === 'install' ? {archiveDigest:scope.wrapperInstallArchive} : {};
  if (intent) check(intent.validationId === validationId
    && Object.entries(archiveBinding).every(([key,value])=>intent[key] === value),
  'NOM_B_REVISION_DEVEE_VALIDATION_LINK_CHANGED');

  if (phase === 'remove') {
    // Cleanup precedes metadata restore even when the mailbox has failed or expired.
    check(typeof assertPilotCleared === 'function', 'NOM_B_REVISION_DEVEE_CLEANUP_REQUIRED');
    await assertPilotCleared({ planHash });
  }
  if (finished) {
    check(finished.jobId === submitted.jobId, 'NOM_B_REVISION_DEVEE_FINAL_RECEIPT_CHANGED');
    if (phase === 'install') check(finished.testsPassed === 35
      && finished.archiveDigest === scope.wrapperInstallArchive, 'NOM_B_REVISION_DEVEE_FINAL_RECEIPT_CHANGED');
    if (phase === 'remove-validation' && finished.outcome === 'terminal_validation_failure') {
      assertExpectedImages(await provider.readClassDigests(), true);
      return { state: 'cleanup_recovery_required', jobId: finished.jobId };
    }
    check(finished.outcome === 'verified', 'NOM_B_REVISION_DEVEE_FINAL_RECEIPT_CHANGED');
    if (phase !== 'remove-validation') assertExpectedImages(await provider.readClassDigests(), phase === 'install');
    return { state: 'verified', jobId: finished.jobId };
  }
  const append = (suffix, data, expectedPreviousHash) => journal.append(prefix + suffix,
    { ...binding, ...data }, { expectedPreviousHash, idempotent: true });

  if (submitted) {
    check(jobId.test(submitted.jobId) && submitted.jobId !== validationId, 'NOM_B_REVISION_DEVEE_SUBMISSION_CHANGED');
    const report = await provider.readReport(submitted.jobId);
    check(report?.id === submitted.jobId, 'NOM_B_REVISION_DEVEE_SUBMISSION_CHANGED');
    if (!report.done) return { state: 'pending', jobId: submitted.jobId };
    if (phase === 'remove-validation' && report.status === 'Failed' && report.success === false
      && report.checkOnly === true && report.rollbackOnError === true
      && Date.parse(report.createdDate) >= Date.parse(intent.startedAt) - 30_000) {
      assertExpectedImages(await provider.readClassDigests(), true);
      await authorize();
      const result = await append('.result', {
        jobId: submitted.jobId, outcome: 'terminal_validation_failure',
      }, chain.at(-1).payload.recordHash);
      return { state: 'cleanup_recovery_required', jobId: submitted.jobId, receiptId: result.id };
    }
    let installProof;
    if (phase === 'install') {
      installProof=verifyNomBRevisionRetryInstallReport({report,id:submitted.jobId,startedAt:intent.startedAt,now:now()});
      assertExpectedImages(await provider.readClassDigests(),true);
    } else if (phase === 'remove-validation') {
      verifyNomBRevisionDeveeFullRestore({ report, archive: restoreArchive, installed: await provider.readClassDigests(), installedAt, now: now() });
    } else {
      assertDeployReport(report, { id: submitted.jobId, validationId, startedAt: intent.startedAt });
      assertExpectedImages(await provider.readClassDigests(), phase === 'install');
    }
    await authorize();
    const result = await append('.result', {
      jobId: submitted.jobId, outcome: 'verified', completedAt: report.completedDate,
      ...(installProof && {...archiveBinding,testsPassed:installProof.testCount}),
    }, chain.at(-1).payload.recordHash);
    return { state: 'verified', jobId: submitted.jobId, receiptId: result.id };
  }
  if (intent) return { state: 'reconcile_original', operationId: binding.operationId };

  check(!phases.slice(position + 1).some(later => recordsFor(chain, later).length), 'NOM_B_REVISION_DEVEE_JOURNAL_ORDER_CHANGED');
  assertExpectedImages(await provider.readClassDigests(), phase !== 'install');
  const admission = phase === 'install' ? await readAdmission() : null;
  if (phase === 'install') verifyNomBRevisionDeveeInstall(admission);
  if (phase === 'remove') {
    const report = await provider.readReport(validationId);
    verifyNomBRevisionDeveeFullRestore({ report, archive: restoreArchive, installed: await provider.readClassDigests(), installedAt, now: now() });
  }
  await authorize();
  const start = await append('.intent', { validationId, ...archiveBinding, startedAt: new Date(now()).toISOString() },
    chain.at(-1)?.payload.recordHash ?? null);
  const id = phase === 'install' ? await provider.deployRetryInstall(admission.installArchive)
    : phase === 'remove-validation' ? await provider.validateRestore(restoreArchive)
    : await provider.quickDeploy(validationId);
  check(jobId.test(id ?? '') && id !== validationId, 'NOM_B_REVISION_DEVEE_RECONCILE_ORIGINAL');
  await append('.submitted', { jobId: id }, start.payload.recordHash);
  return { state: 'pending', jobId: id };
}
