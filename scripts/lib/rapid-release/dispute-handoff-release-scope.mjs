export const DISPUTE_HANDOFF_ORIGINAL_QUALIFICATION_ID = 'rapid-58250220c01d-dispute-handoff-qualification';
export const DISPUTE_HANDOFF_RUNTIME_QUALIFICATION_ID = 'rapid-58250220c01d-dispute-handoff-qualification-recovery';
export const DISPUTE_HANDOFF_TERMS_QUALIFICATION_ID = 'rapid-58250220c01d-dispute-handoff-terms-smoke';
export const DISPUTE_HANDOFF_CONTROLLER_QUALIFICATION_ID = 'rapid-58250220c01d-dispute-hosted-acl-qualification';
export const DISPUTE_ROUTING_RELEASE_ID = 'rapid-sc-legacy-dispute-hosted-acl-v2';

export function isDisputeHandoffQualification(releaseId) {
  return releaseId === DISPUTE_HANDOFF_CONTROLLER_QUALIFICATION_ID || releaseId === DISPUTE_HANDOFF_TERMS_QUALIFICATION_ID;
}

export const DISPUTE_HANDOFF_RELEASE = Object.freeze({
  "releaseId": DISPUTE_ROUTING_RELEASE_ID,
  "candidate": {
    "sha": "ac2093a7335dccd1f93c8643c1c1e671893bd4d7",
    "sourceDigest": "fbe2f34aa347cf46cb24444310b9b6280d5d4c2f14f1ab536e97f6878039dff5",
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
  digest: 'e6aabb8f06ee386740741e15de7b97b6af2fa3236a9a9d9fb2a418fafb967cc4',
  transactionEnvelope: true,
})]);
