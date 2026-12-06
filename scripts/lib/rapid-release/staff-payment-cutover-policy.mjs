export const staffPaymentJobName = 'FCOS Staff Payment Rate Reconciliation';
export const staffPaymentFinanceActorId = '0052x000000hz8XAAQ';
export const staffPaymentFinanceTimezone = 'Asia/Hong_Kong';
export const staffPaymentProbePurpose = 'staff-payment-readiness';
const hourly = /^0 (?:[0-9]|[1-5][0-9]) \* \* \* \?$/u;

export function exactStaffPaymentActivation(activation) {
  return activation && Object.keys(activation).sort().join(',') === 'cronExpression,dispatcherSha,financeActorId'
    && activation.financeActorId === staffPaymentFinanceActorId && hourly.test(activation.cronExpression)
    && /^[a-f0-9]{40}$/u.test(activation.dispatcherSha || '');
}
