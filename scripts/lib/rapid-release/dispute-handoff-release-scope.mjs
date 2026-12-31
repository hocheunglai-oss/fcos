export const DISPUTE_HANDOFF_ORIGINAL_QUALIFICATION_ID = 'rapid-58250220c01d-dispute-handoff-qualification';
export const DISPUTE_HANDOFF_RUNTIME_QUALIFICATION_ID = 'rapid-58250220c01d-dispute-handoff-qualification-recovery';
export const DISPUTE_HANDOFF_TERMS_QUALIFICATION_ID = 'rapid-58250220c01d-dispute-handoff-terms-smoke';
export const DISPUTE_HANDOFF_CONTROLLER_QUALIFICATION_ID = 'rapid-58250220c01d-dispute-routing-qualification';
export const DISPUTE_ROUTING_RELEASE_ID = 'rapid-sc-legacy-dispute-routing-v1';

export function isDisputeHandoffQualification(releaseId) {
  return releaseId === DISPUTE_HANDOFF_CONTROLLER_QUALIFICATION_ID || releaseId === DISPUTE_HANDOFF_TERMS_QUALIFICATION_ID;
}

export const DISPUTE_HANDOFF_RELEASE = Object.freeze({
  "releaseId": DISPUTE_ROUTING_RELEASE_ID,
  "candidate": {
    "sha": "85fe8633383a60ee52d41135f1212ae2b7bc3d17",
    "sourceDigest": "ee85d6cf1cacfbe3ceb2514832841662028bb243bcae6858c31354a2ddd303be",
    "lockDigest": "8d212b18bd5f5016717c8cc844a7bed0665b43e41690e7bfc9710c8d54560ea5"
  },
  "previous": {
    "sha": "58250220c01db1717a6f02dce596cba1162ec8bd",
    "deploymentId": "dpl_DR2EwiapCPz9JAzsDZQMfwm6YK32",
    "configurationDigest": "2b4f8c9c1a2ad739a54798c7ae8fba0d3f31a7d53a5c401019df66c9cd461b34",
    "schemaDigest": "1fd065992203bd76acb542f9700ab67964cded105512a852de0c6df593062e47",
    "tradeFxRuntimeDigest": "62dddf7376b406f190d6949da2e1795467efd29815efd896cd41bb24743c9853",
    "tradeFxReporterDigest": "1684bb98a1dbe7b4fd34895f575409da8b1b8a52bc1e21108863a0abe314e000"
  },
  "paths": [
    "api/_disputeBuyerCredit.js",
    "api/_disputeHandoffHandlers.js",
    "api/_disputeHandoffs.js",
    "api/_graphEmail.js",
    "api/_handlerPolicyRegistry.js",
    "api/functions/[name].js",
    "scripts/fixtures/dispute-sender-migration-replay.sql",
    "scripts/fixtures/release-audit-migration-replay.mjs",
    "scripts/prepare-ci-supabase-replay.mjs",
    "src/components/common/DisputeHandoffPanel.jsx",
    "src/pages/DisputeWorkflow.jsx",
    "supabase/migrations/20261231085500_dispute_settlement_handoffs.sql",
    "tests/disputeBuyerCredit.test.js",
    "tests/disputeHandoffMigration.test.js",
    "tests/disputeHandoffs.test.js",
    "tests/releaseAuditMigrationReplay.test.js"
  ]
});

export const disputeHandoffMigrations = Object.freeze([Object.freeze({
  path: 'supabase/migrations/20261231085500_dispute_settlement_handoffs.sql',
  digest: '6b14f3bc9b4b03efab4d26198b1dcdb8084303b03fb2d162b91fbaf99d443bee',
  transactionEnvelope: true,
})]);
