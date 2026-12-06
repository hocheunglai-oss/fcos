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
