export const staffPaymentJobName = 'FCOS Staff Payment Rate Reconciliation';
export const staffPaymentFinanceActorId = '0052x000000hz8XAAQ';
export const staffPaymentFinanceTimezone = 'Asia/Hong_Kong';
export const staffPaymentProbePurpose = 'staff-payment-readiness';
const hourly = /^0 (?:[0-9]|[1-5][0-9]) \* \* \* \?$/u;

export const staffPaymentBootstrapPin = Object.freeze({
  candidate: 'e377f61efdbf83a911d43748cb7ccea0d6762fd4',
  controller: 'ba6ee9648d0daf7b065ccbb72a536c48240294ff',
  dispatcher: 'ba6ee9648d0daf7b065ccbb72a536c48240294ff',
  releaseId: 'rapid-e377f61efdbf-fx-staff-payment',
  successorReleaseId: 'rapid-e377f61efdbf-fx-staff-payment-bootstrap-recovery',
  manifestHash: 'fc3c59e4553080b07a09173b5e9c220635d180ed142304366a9e86052686e330',
  archivedAdapter: '896bd1cacaa0e8d107d87ea6d87705ea2e9c9dba6086addce01824aa29a616df',
  createdAt: '2026-12-06T08:55:19.091Z',
  previousObservedAt: '2026-12-06T08:55:09.331Z',
  deveeJob: '0AfHF000007NAlp0AG',
});

export function isStaffPaymentBootstrapSuccessor(manifest) {
  return manifest.releaseId === staffPaymentBootstrapPin.successorReleaseId;
}

export function isStaffPaymentBootstrapLocator(locator) {
  return Boolean(locator) && Object.keys(locator).length === 2 && locator.jobId === staffPaymentBootstrapPin.deveeJob
    && Number.isSafeInteger(locator.receiptId) && locator.receiptId > 0;
}

export function exactStaffPaymentActivation(activation) {
  return activation && Object.keys(activation).sort().join(',') === 'cronExpression,dispatcherSha,financeActorId'
    && activation.financeActorId === staffPaymentFinanceActorId && hourly.test(activation.cronExpression)
    && /^[a-f0-9]{40}$/u.test(activation.dispatcherSha || '');
}

export const staffPaymentStageRecovery = Object.freeze({
  releaseId: 'rapid-e377f61efdbf-fx-staff-payment-stage-recovery',
  originalController: 'fe5dc494db57926537647bb7b1b9ad53eb64c536',
  originalManifest: '3f0388b116dd551c33a1c93924f92838204e0beb26a3205d62e909beab0f6eba',
  originalAdapter: 'b46e97b1fd76c9da3c3d4a5a504101b677c2bbf22404bd9995a5a439ed680164',
  originalCreatedAt: '2026-12-06T11:06:03.749Z',
  originalObservedAt: '2026-12-06T11:05:54.663Z',
  originalDeployment: 'dpl_13DjT57YoMZHERR4XLzRevSeApj3',
  qualityRun: 47642012272,
  qualityWorkflowBlob: '0d6989e63a908e1d1c617a96d251dc80bb80fa18',
  archiveId: 15985135073,
  archiveDigest: 'sha256:396a9067f7b59a13343149ffcb19c731ee4d9a151b2f45ecb38694b604a2584e',
  buildReceiptDigest: '411e84027e4706fbddc4383dcc5db9a738f670ec4360a62e3b26af2f6517862c',
});

export function isStaffPaymentStageRecovery(manifest) {
  return manifest.releaseId === staffPaymentStageRecovery.releaseId;
}
