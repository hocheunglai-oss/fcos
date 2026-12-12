import { digest, isDigest, requireCondition } from './contract.mjs';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';

// Construct only inside an admitted protected executor. The executor owns
// the native run and repository-wide queue. This adapter narrows its scope.
export function createDeveeCompleteSourceAdapter({
  fingerprint, orgId, validationJobId, runId, attempt, verifyExecution, readValidationReceipt, journal,
}) {
  requireCondition(isDigest(fingerprint) && orgId === fcosSalesforceEnvironment('devee').orgId
    && Number.isSafeInteger(runId) && runId > 0 && Number.isSafeInteger(attempt) && attempt > 0
    && /^0Af[A-Za-z0-9]{15}$/.test(validationJobId)
    && typeof verifyExecution === 'function' && typeof readValidationReceipt === 'function' && typeof journal?.checkpoint === 'function'
    && typeof journal?.assertNoUnresolvedOtherRelease === 'function'
    && typeof journal?.readSalesforceCheckpoints === 'function',
  'DEVEE_COMPLETE_ADAPTER_BINDING_REQUIRED');

  function assertScope(binding, operations) {
    requireCondition(binding.fingerprint === fingerprint && binding.stage === 'devee'
      && operations.includes(binding.operation), 'DEVEE_COMPLETE_ADAPTER_SCOPE_MISMATCH');
  }

  async function admittedExecution() {
    const execution = await verifyExecution();
    requireCondition(execution?.runId === runId && execution.attempt === attempt
      && Date.parse(execution.expiresAt) > Date.now(), 'DEVEE_COMPLETE_ADAPTER_EXECUTION_REQUIRED');
    return execution;
  }

  const journalTarget = operation => operation === 'shared-publication'
    ? { stage: 'shared_mirror', operation: 'publication' }
    : { stage: 'devee', operation };

  return {
    async adoptValidation(binding) {
      requireCondition(binding.fingerprint === fingerprint && binding.stage === 'devee' && binding.orgId === orgId,
        'DEVEE_COMPLETE_ADAPTER_SCOPE_MISMATCH');
      await journal.assertNoUnresolvedOtherRelease();
      await admittedExecution();
      const receipt = await readValidationReceipt();
      requireCondition(receipt?.jobId === validationJobId && receipt?.sourceTreeHash === binding.sourceTreeHash
        && receipt?.fingerprint === fingerprint && receipt?.orgId === orgId && receipt?.testLevel === 'RunLocalTests',
      'DEVEE_COMPLETE_ADAPTER_VALIDATION_MISMATCH');
      return receipt;
    },
    ownership: {
      async assert(binding) {
        assertScope(binding, ['deployment', 'shared-publication']);
        requireCondition(binding.orgId === orgId, 'DEVEE_COMPLETE_ADAPTER_SCOPE_MISMATCH');
        await journal.assertNoUnresolvedOtherRelease();
        const execution = await admittedExecution();
        const target = journalTarget(binding.operation);
        const checkpoints = await journal.readSalesforceCheckpoints(fingerprint);
        requireCondition(!checkpoints.some(event => event.stage === target.stage
          && event.operation === target.operation && event.outcome === 'pending'),
        'DEVEE_COMPLETE_ADAPTER_ORIGINAL_OPERATION_PENDING');
        const { runId, attempt, expiresAt } = execution;
        return { ...binding, expiresAt, receiptId: digest({ binding, runId, attempt, validationJobId }) };
      },
    },
    journal: {
      async checkpoint(event) {
        assertScope(event, ['validation', 'deployment', 'shared-publication']);
        const { operation, record } = event;
        if (operation === 'validation') {
          requireCondition(record?.status === 'Succeeded' && record.checkOnly === true
            && record.jobId === validationJobId, 'DEVEE_COMPLETE_ADAPTER_VALIDATION_MISMATCH');
        }
        if (operation === 'deployment') {
          requireCondition(record?.validationJobId === validationJobId && record.checkOnly === false,
            'DEVEE_COMPLETE_ADAPTER_VALIDATION_MISMATCH');
        }
        await admittedExecution();
        return journal.checkpoint({ ...event, ...journalTarget(operation) });
      },
    },
  };
}
