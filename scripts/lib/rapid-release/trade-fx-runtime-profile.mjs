import { isNomBForwardControllerQualification, nomBForwardControllerQualificationId,
  nomBForwardLive, nomBForwardQualificationId } from './outlook-nom-b-forward-stage-pin.mjs';
import { isNomBForwardDeveeClosureQualification, nomBForwardDeveeClosureQualificationId }
  from './outlook-nom-b-forward-devee-closure-scope.mjs';
import { DISPUTE_HANDOFF_CONTROLLER_QUALIFICATION_ID, DISPUTE_HANDOFF_ORIGINAL_QUALIFICATION_ID, DISPUTE_HANDOFF_RUNTIME_QUALIFICATION_ID, DISPUTE_HANDOFF_TERMS_QUALIFICATION_ID, isDisputeHandoffQualification, DISPUTE_HANDOFF_RELEASE, disputeHandoffMigrations } from './dispute-handoff-release-scope.mjs';
import { isDeepStrictEqual } from 'node:util';
import { createHash } from 'node:crypto';
import { isStaffPaymentStageRecovery, exactStaffPaymentActivation, isStaffPaymentBootstrapLocator, staffPaymentBootstrapPin } from './staff-payment-cutover-policy.mjs';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { validateReviewedTradeFxRateDigests } from './trade-fx-reviewed-rates.mjs';
import { assertTradeFxStagedDenials, verifyActivationReadback } from './trade-fx-canonical-activation.mjs';
import { canonicalFcosE2eCandidateUrl } from '../../verify-e2e-candidate.mjs';
import { pr542DeveeRehearsalGmBaseline, pr542DeveeRehearsalLive } from './outlook-devee-rehearsal-baseline.mjs';
import { dashboardSelectedYearCandidate, dashboardSelectedYearLineageRecoveryId, decemberDashboardPilotRecoveryId, decemberDashboardRecoveryId, matchesRoutineRelease, outlookStartupRelease,
  nomBDisabledFilingCandidate, nomBDisabledFilingRecoveryId, nomBDisabledFilingLineageRecoveryId, nomBDisabledFilingHongKong, nomBDisabledFilingAfterPortClearance, nomBDisabledAfterReview, nomBPairedPilotStage, alignedNomBPilotStage, alignedNomBPilotStages, findAlignedNomBPilotStage, nomBForwardStage, nomBRevisionStage, nomBOAuthPortClearanceSource, nomBOAuthPortClearanceDeployment,
  gmDirectCharges, hkAgentCharges, issuedReceivableRelease, outlookStartupScope, outlookTermsRecoveryId, routineReporterReleaseId, routineReporterScope, updatesRecoveryId } from './routine-reporter-scope.mjs';

export const TRADE_FX_RUNTIME_PROFILE = 'eur-hkd-activation-v1';
export const TRADE_FX_SIGNED_RUNTIME_PROFILE = 'eur-hkd-signed-runtime-v1';
export const TRADE_FX_CONTINUATION_RUNTIME_PROFILE = 'eur-hkd-signed-continuation-v1';
export const TRADE_FX_DEDICATED_REPORTER_PROFILE = 'eur-hkd-dedicated-reporter-v1';
const continuationCandidate = '61b883c04f0e7699fb9f9eb4109e6fc30d3a1ead';
const continuationDeployment = 'dpl_6rNAoPh7S6VpdUobRYgvpy2A8nxG';
const foundationSha = 'bd667b5bedad905101f31a7e2152ee15d1dd26a8';
export const STAFF_PAYMENT_REPORTER_PREDECESSOR = Object.freeze({
  sha: '36a13b88687d6308d607ba8d29ddb597b2489990',
  deploymentId: 'dpl_6LuBZVCMTCxB2CgpibgTqj1K7LNB',
  buildId: 'a767cee6aabb7c868e761601b80a27897189cc9a888b18ea19d28e554c5554a0',
  releaseId: 'rapid-36a13b88687d-fx-dedicated-reporter',
  manifestHash: 'd755ebc1db1af5a4684a2025e1228189a4484f6bfe04d65141d1649092465075',
  reportingActorHash: '6336db0227a6d7366a2e51387ba63d55d16374610c36045e39edc842180eebd5',
  reporterConfigDigest: 'a7955f547531688982d328e2afc47ed9e2038736cbc2dbaecce5e240dcb94c14',
  permissionScopeDigest: 'fafa39b53ec2a9d40f6a15633a59fd78368f74a81723e66e48001b17593dc291',
});
const stemFixedReporterDeployment = Object.freeze({
  sha: '958a485315cc24d7f056462eac659ebb4825e06e',
  deploymentId: 'dpl_2hGRw12HCb4tHM9yDjzrMSYZ7sWy',
  configurationDigest: 'dfe8ea3c308ccced1235f4eb9ab42513c13b55fc3bd42342f461df4d274c070c',
  schemaDigest: '17a6164170f3933514ed0f7683d3e69e3463edf710730390b6a7a5a96d928ed2',
});
export const MONTHLY_OFFICE_REPORTER_RELEASE = Object.freeze({
  releaseId: 'rapid-b70e9e4d0d22-monthly-office-reporter',
  candidate: Object.freeze({
    sha: 'b70e9e4d0d220805a9f8c3e7c7c3b6744c25f358',
    sourceDigest: '0d37a11b4cb7a3b6476d525eb4ccade3cfda70ff98f46cbbd9c46bd18f94ff90',
    lockDigest: '06bec454c45f3b97cc1e7067b11370a7bcb24fe1f7b9cb85ddb7265ed48ac642',
  }),
  previous: stemFixedReporterDeployment,
  paths: Object.freeze([
    'api/_handlerPolicyRegistry.js',
    'api/_monthlyOfficeReport.js',
    'api/_monthlyOfficeReportExport.js',
    'api/_monthlyOfficeReportWorkbook.js',
    'api/functions/[name].js',
    'e2e/dashboard-monthly-office-report.spec.js',
    'e2e/fixtures/dashboard-preview.jsx',
    'package-lock.json',
    'package.json',
    'src/api/appClient.js',
    'src/components/dashboard/DashboardStemTable.jsx',
    'src/components/dashboard/MonthlyOfficeReportExport.jsx',
    'src/pages/DashboardSettings.jsx',
    'tests/monthlyOfficeReport.test.js',
    'tests/monthlyOfficeReportExport.test.js',
    'tests/monthlyOfficeReportWorkbook.test.js',
  ]),
});
export const DOLPHIN_REPORTER_RELEASE = Object.freeze({
  releaseId: 'rapid-31f03e526b02-dolphin-variable-charge',
  candidate: Object.freeze({
    sha: '31f03e526b020510dfd4a69ce2c330e42b50a1ef',
    sourceDigest: 'b1bcd9743fb84c0601596ef699ddad1762832461f75e627fa7ac347a123744c6',
    lockDigest: '06bec454c45f3b97cc1e7067b11370a7bcb24fe1f7b9cb85ddb7265ed48ac642',
  }),
  previous: Object.freeze({
    ...stemFixedReporterDeployment,
    sha: MONTHLY_OFFICE_REPORTER_RELEASE.candidate.sha,
    deploymentId: 'dpl_DvBUrTPHUKy3ufkv6BehJHYZMdXz',
  }),
  paths: Object.freeze([
    'e2e/fixtures/variable-charge-review.jsx',
    'e2e/variable-charge-review.spec.js',
    'src/components/payments/VariableCharges.jsx',
    'src/lib/variableChargeRules.js',
    'tests/variableChargeRules.test.js',
  ]),
});
export const DOLPHIN_CONTROLLER_QUALIFICATION_ID = 'rapid-b70e9e4d0d22-dolphin-controller-qualification';
export const DASHBOARD_CONTROLLER_QUALIFICATION_ID = 'rapid-31f03e526b02-dashboard-controller-qualification';
export const DASHBOARD_RECOVERY_CONTROLLER_QUALIFICATION_ID = 'rapid-31f03e526b02-dashboard-recovery-controller-qualification';
export const DASHBOARD_REPORTER_RELEASE = Object.freeze({
  releaseId: 'rapid-23185d61bbd4-dashboard-reporting',
  candidate: Object.freeze({
    sha: '23185d61bbd425e06d35e0a0e294ce1fa2da15a4',
    sourceDigest: '338729d0a5dad0dfa61ba43aad2865f9943b06ce18710472117e9b5c8e2e9887',
    lockDigest: '06bec454c45f3b97cc1e7067b11370a7bcb24fe1f7b9cb85ddb7265ed48ac642',
  }),
  previous: Object.freeze({
    ...DOLPHIN_REPORTER_RELEASE.previous,
    sha: DOLPHIN_REPORTER_RELEASE.candidate.sha,
    deploymentId: 'dpl_3SBuGDCdebziu72woHjfQvgxAKEy',
  }),
  paths: Object.freeze([
    '.github/workflows/quality.yml',
    'api/_dashboardDateScope.js',
    'api/_decisionDashboard.js',
    'api/functions/[name].js',
    'e2e/fixtures/dashboard-recovery.jsx',
    'scripts/fixtures/release-audit-migration-replay.mjs',
    'scripts/fixtures/release-audit-migration-replay.sql',
    'scripts/prepare-ci-supabase-replay.mjs',
    'scripts/verify-migrations.mjs',
    'src/components/Layout.jsx',
    'src/components/dashboard/DashboardAnalytics.jsx',
    'tests/buildProvenance.test.js',
    'tests/dashboardDateScope.test.js',
    'tests/decisionDashboard.test.js',
    'tests/releaseAuditMigrationReplay.test.js',
  ]),
});
export const NOM_B_CONTROLLER_QUALIFICATION_ID = 'rapid-23185d61bbd4-nom-b-controller-qualification';
export const NOM_B_WEEKLY_REPORTER_RELEASE = Object.freeze({
  releaseId: 'rapid-aa715cdab5fe-nom-b-weekly',
  candidate: Object.freeze({
    sha: 'aa715cdab5fedd6d9db501d2b0f00b8ca9dca393',
    sourceDigest: 'ed2e70e5025ce130e277578bcdd7d30215df2a087f1d3b0660dae1bcf86f9628',
    lockDigest: '06bec454c45f3b97cc1e7067b11370a7bcb24fe1f7b9cb85ddb7265ed48ac642',
  }),
  previous: Object.freeze({
    ...DASHBOARD_REPORTER_RELEASE.previous,
    sha: DASHBOARD_REPORTER_RELEASE.candidate.sha,
    deploymentId: 'dpl_Cy8NrzXescJBwpdBZBVXnUaubbSY',
  }),
  paths: Object.freeze([
    'api/_graphEmail.js',
    'api/_handlerPolicyRegistry.js',
    'api/_marketCronIngress.js',
    'api/_missingNomBWeekly.js',
    'api/functions/[name].js',
    'docs/missing-nom-b-weekly.md',
    'e2e/fixtures/missing-nom-b-weekly.html',
    'e2e/fixtures/missing-nom-b-weekly.jsx',
    'e2e/missing-nom-b-weekly.spec.js',
    'playwright.missing-nom-b-weekly.config.js',
    'shared/functionContracts.js',
    'src/App.jsx',
    'src/pages/MissingNomBWeekly.jsx',
    'src/pages/MyCommitments.jsx',
    'supabase/migrations/20261201090000_missing_nom_b_weekly.sql',
    'supabase/tests/missing_nom_b_weekly_fixture.sql',
    'tests/externalActionGates.test.js',
    'tests/functionContracts.test.js',
    'tests/missingNomBWeekly.test.js',
    'vercel.json',
  ]),
});
const nomBWeeklyAdapterPin = Object.freeze({
  adapter: 'nom-b-weekly-migration',
  adapterDigest: 'df0a842482d41916031afb06e625a3b426fe6b9612f7aee0c54ecc1a25567ad2',
  migrationPath: 'supabase/migrations/20261201090000_missing_nom_b_weekly.sql',
  migrationDigest: 'a6930edeb46e3b721adeff1866f80d2317ca2c5c0b381c3c75c75bb4c4cfbd2b',
});

function exactSingleMigrationPrerequisites(prerequisites, pin) {
  const plan = prerequisites?.plan;
  const migration = plan?.migrations?.[0];
  return prerequisites?.adapter === pin.adapter
    && prerequisites.adapterDigest === pin.adapterDigest
    && plan && Object.keys(plan).length === 1 && Array.isArray(plan.migrations) && plan.migrations.length === 1
    && migration && Object.keys(migration).length === 2
    && migration.path === pin.migrationPath && migration.digest === pin.migrationDigest;
}
export const PROFORMA_DATE_CONTROLLER_QUALIFICATION_ID = 'rapid-aa715cdab5fe-proforma-date-controller-qualification';
export const PROFORMA_PDF_QAT_CONTROLLER_QUALIFICATION_ID = 'rapid-aa715cdab5fe-proforma-pdf-qat-controller-qualification';
export const PROFORMA_PDF_PRODUCTION_CONTROLLER_QUALIFICATION_ID = 'rapid-aa715cdab5fe-proforma-pdf-production-controller-qualification';
export const PROFORMA_PDF_FIXTURE_RECOVERY_QUALIFICATION_ID = 'rapid-aa715cdab5fe-proforma-pdf-fixture-recovery-qualification';
export const SALESFORCE_METADATA_CONTROLLER_QUALIFICATION_ID = 'rapid-aa715cda-reusable-salesforce-metadata-qualification';
export const SALESFORCE_METADATA_REPORT_RECOVERY_QUALIFICATION_ID = 'rapid-aa715cda-salesforce-metadata-report-recovery-qualification';
export const SALESFORCE_METADATA_EVIDENCE_QUALIFICATION_ID = 'rapid-aa715cda-salesforce-metadata-evidence-qualification';
export const SALESFORCE_ROUTINE_DEFAULT_QUALIFICATION_ID = 'rapid-aa715cda-salesforce-routine-default-qualification';
export const MAYSHEN_PERMISSION_READBACK_QUALIFICATION_ID = 'rapid-aa715cda-mayshen-permission-readback-qualification';
export const CORRECTED_PDF_PRODUCTION_QUALIFICATION_ID = 'rapid-aa715cda-corrected-pdf-production-qualification';
export const PROFORMA_LIFECYCLE_DEVEE_QUALIFICATION_ID = 'rapid-aa715cda-proforma-lifecycle-devee-qualification';
export const PROFORMA_LIFECYCLE_PROMOTION_QUALIFICATION_ID = 'rapid-aa715cda-proforma-lifecycle-promotion-qualification';
export const PROFORMA_LIFECYCLE_QAT_RECOVERY_QUALIFICATION_ID = 'rapid-aa715cda-proforma-lifecycle-qat-recovery-qualification';
export const PROFORMA_DATE_CONTROLLER_LIVE = Object.freeze({
  sha: NOM_B_WEEKLY_REPORTER_RELEASE.candidate.sha,
  deploymentId: 'dpl_DZXsQ17knYL3pmKrrcvSBKmmELgM',
  configurationDigest: NOM_B_WEEKLY_REPORTER_RELEASE.previous.configurationDigest,
  schemaDigest: 'db4bbe707b45ca8ffa1c7c206d326b93eb54f67e6e0251a043ba95a000499e42',
});

export const CIA_REPORTER_RELEASE = Object.freeze({
  releaseId: 'rapid-c0b8f513a35c-cia-proforma-reminder',
  candidate: Object.freeze({
    sha: 'c0b8f513a35c4079523cc8542ea5a332503c6078',
    sourceDigest: '0bf94b4e4b4990fe24572529181c0c303278de6d0212c87c1ad759577486a7db',
    lockDigest: '06bec454c45f3b97cc1e7067b11370a7bcb24fe1f7b9cb85ddb7265ed48ac642',
  }),
  previous: PROFORMA_DATE_CONTROLLER_LIVE,
  paths: Object.freeze([
    'api/_paymentReminderCurrency.js',
    'api/_paymentReminderPresentation.js',
    'api/functions/[name].js',
    'tests/paymentReminderCurrency.test.js',
    'tests/paymentReminderReviewScope.test.js',
  ]),
});
export const CIA_REPORTER_CONTROLLER_QUALIFICATION_ID = 'rapid-aa715cda-cia-reporter-controller-qualification';

export const RELEASE_LIST_CONTROLLER_QUALIFICATION_ID = 'rapid-c0b8f513a35c-release-list-controller-qualification';
export const RELEASE_LIST_REPORTER_RELEASE = Object.freeze({
  releaseId: 'rapid-cc713f3aadd2-release-list',
  candidate: Object.freeze({
    sha: 'cc713f3aadd29cb6d275d3afbb6259d057d12fd7',
    sourceDigest: '7de4bf0f14be66c20b32618e9ec5d8604f14144d49c63ee4c40c10af934bdce8',
    lockDigest: CIA_REPORTER_RELEASE.candidate.lockDigest,
  }),
  previous: Object.freeze({
    ...CIA_REPORTER_RELEASE.previous,
    sha: CIA_REPORTER_RELEASE.candidate.sha,
    deploymentId: 'dpl_4hDMzRfisz7xUMttokHsSqsjWnZ9',
  }),
  paths: Object.freeze([
    '.github/workflows/quality.yml',
    'api/_releaseList.js',
    'api/_releaseListEvidence.js',
    'api/_releaseListStore.js',
    'api/functions/[name].js',
    'api/release-list.js',
    'docs/release-list.md',
    'scripts/deploy-salesforce-reviewed-manifest.mjs',
    'scripts/lib/salesforce-release-list-evidence.mjs',
    'scripts/lib/salesforce-reviewed-release.mjs',
    'src/api/appClient.js',
    'src/components/admin/ReleaseListPanel.jsx',
    'src/lib/authModules.js',
    'src/pages/SettingsWorkspace.jsx',
    'supabase/migrations/20261211090000_release_list.sql',
    'tests/releaseAuditMigrationReplay.test.js',
    'tests/releaseList.test.js',
  ]),
});
export const RELEASE_LIST_MIGRATION_PIN = Object.freeze({
  adapter: 'release-list-migration',
  adapterDigest: 'b174d3fc5331b3f06a5405b8b1f28ef2a17227a78dfb87011972522f2ab42302',
  migrationPath: 'supabase/migrations/20261211090000_release_list.sql',
  migrationDigest: 'e4e9096e193529b4e9da1b162055cf1fbed8979b6cf100ea0f293b08cc5bdab9',
});

export const ROUTINE_SPEED_QUALIFICATION_ID = 'rapid-cc713f3aadd2-salesforce-routine-speed-qualification-v2';
export const ROUTINE_SPEED_LIVE = Object.freeze({
  ...RELEASE_LIST_REPORTER_RELEASE.previous,
  sha: RELEASE_LIST_REPORTER_RELEASE.candidate.sha,
  deploymentId: 'dpl_FWnVJu4dZoqUnbX6tz35DWsU97R9',
  schemaDigest: '66826dd0d7ccba04549c86bbe53e5ebaaed61036f059d00da9b45c98f8b67968',
});

export const AUTOMATION_QUALIFICATION_ID = 'rapid-d8f80cc21fac-release-list-automation-qualification';
export const AUTOMATION_LIVE_SOURCE = Object.freeze({
  sha: 'd8f80cc21fac9d7dd12ce92a3e8676ff91ea1a69',
  sourceDigest: '3032d4a4398866e251c837546494e35c992583d0bdfe3ece342331f53bbfde6a',
  lockDigest: RELEASE_LIST_REPORTER_RELEASE.candidate.lockDigest,
});
export const AUTOMATION_REPORTER_RELEASE = Object.freeze({
  releaseId: 'rapid-8de43093dec0-release-list-automation',
  candidate: Object.freeze({
    sha: '8de43093dec0e90f9293e8ea431124897349b812',
    sourceDigest: '1d7913cc60c3888a74f68a4b899536a40833dda376d4ea076ed72d398d2aae4f',
    lockDigest: AUTOMATION_LIVE_SOURCE.lockDigest,
  }),
  previous: Object.freeze({
    ...ROUTINE_SPEED_LIVE,
    sha: AUTOMATION_LIVE_SOURCE.sha,
    deploymentId: 'dpl_4XV1jhSLPdkUNMprLh7tzuf91oGY',
  }),
  paths: Object.freeze([
    'api/_handlerPolicyRegistry.js',
    'api/_marketCronIngress.js',
    'api/_releaseList.js',
    'api/_releaseListEvidence.js',
    'api/_releaseListStore.js',
    'api/_releaseListSync.js',
    'api/functions/[name].js',
    'docs/release-list.md',
    'src/components/admin/ReleaseListPanel.jsx',
    'supabase/migrations/20261212160000_release_list_automation.sql',
    'tests/externalActionGates.test.js',
    'tests/marketCronIngress.test.js',
    'tests/releaseList.test.js',
    'vercel.json',
  ]),
});
export const AUTOMATION_MIGRATION_PIN = Object.freeze({
  adapter: RELEASE_LIST_MIGRATION_PIN.adapter,
  adapterDigest: '709295c75a8acb9880dd5c1806bde7cd80fd1f7e0dc6575b6eb6f61ba43489c7',
  migrationPath: 'supabase/migrations/20261212160000_release_list_automation.sql',
  migrationDigest: '95248aa2b7843010bbf6a0c20d3ee5d598d26af7058eb3562b6f09dc107b1308',
});

export const ROUTINE_CLEANUP_QUALIFICATION_ID = 'rapid-8de43093dec0-routine-cleanup-qualification';
export const INVOICE_ACCEPTANCE_QUALIFICATION_ID = 'rapid-8de43093dec0-invoice-acceptance-qualification';
export const INVOICE_ACCEPTANCE_LIVE = Object.freeze({
  ...AUTOMATION_REPORTER_RELEASE.previous,
  sha: AUTOMATION_REPORTER_RELEASE.candidate.sha,
  deploymentId: 'dpl_BWjP6sef6vmqLtC9s2wZHw4LwiFG',
  schemaDigest: 'a90ffc4971a015a8f6c0ccce5635d532f553b6ca977acfd3f9e6b28866ab66b3',
});

// A lockfile transition requires an exact source pin. Keep the ordinary path lock unchanged.
export const BACKLOG_APP_QUALIFICATION_ID = 'rapid-8de43093dec0-backlog-app-qualification';
export const BACKLOG_APP_REPORTER_RELEASE = Object.freeze({
  releaseId: 'rapid-27447937d5e6-backlog-app',
  candidate: Object.freeze({
    sha: '27447937d5e6ce1dc3e47c7b070970682791d4cf',
    sourceDigest: 'f21627e7e0651c97f3d1d36a2f69a09c145c6d3fbf554fc82529a7e69f48d238',
    lockDigest: 'dd8072b0044661e9b7024e5dd09bbf9090246f7d0f2045ba878dc530082a813b',
  }),
  previous: INVOICE_ACCEPTANCE_LIVE,
  paths: Object.freeze(['api/_releaseListEvidence.js', 'package-lock.json', 'package.json', 'tests/releaseList.test.js']),
});
export const WEEKLY_OUTCOME_QUALIFICATION_ID = 'rapid-27447937d5e6-weekly-outcome-qualification';
export const WEEKLY_OUTCOME_RELEASE = Object.freeze({
  releaseId: 'rapid-bc1b093643f4-weekly-outcome',
  candidate: Object.freeze({
    sha: 'bc1b093643f4eb59d8a3fa2e4b4db0abcab251d2',
    sourceDigest: '85385c45019c156b778bbf4251cea7b3dc4a36c6398731cd8ae464107d7574fd',
    lockDigest: BACKLOG_APP_REPORTER_RELEASE.candidate.lockDigest,
  }),
  previous: Object.freeze({
    sha: BACKLOG_APP_REPORTER_RELEASE.candidate.sha,
    deploymentId: 'dpl_6Kit614ZpTv6mwMeW96p8cRzd5wz',
    configurationDigest: BACKLOG_APP_REPORTER_RELEASE.previous.configurationDigest,
    schemaDigest: BACKLOG_APP_REPORTER_RELEASE.previous.schemaDigest,
  }),
  paths: Object.freeze([
    'api/_missingNomBWeekly.js', 'e2e/missing-nom-b-weekly.spec.js', 'playwright.missing-nom-b.config.js',
    'src/pages/MissingNomBWeekly.jsx', 'tests/missingNomBMigration.test.js', 'tests/missingNomBWeekly.test.js',
  ]),
});

export const DASHBOARD_CLEAR_QUALIFICATION_ID = 'rapid-bc1b093643f4-dashboard-clear-qualification';
export const DASHBOARD_CLEAR_RELEASE = Object.freeze({
  releaseId: 'rapid-481af9d956ad-dashboard-clear',
  candidate: Object.freeze({
    sha: '481af9d956adaca20c85c50c242f5e24853d38da',
    sourceDigest: '7a40315ed04414d98a7021013142603367386a5dd5dade6c7037165cdc5bd5dc',
    lockDigest: WEEKLY_OUTCOME_RELEASE.candidate.lockDigest,
  }),
  previous: Object.freeze({
    sha: WEEKLY_OUTCOME_RELEASE.candidate.sha,
    deploymentId: 'dpl_2AAmeCtCErTiHtZxjUmXWCSkVV2m',
    configurationDigest: WEEKLY_OUTCOME_RELEASE.previous.configurationDigest,
    schemaDigest: WEEKLY_OUTCOME_RELEASE.previous.schemaDigest,
  }),
  paths: Object.freeze([
    'e2e/dashboard-recovery.spec.js', 'e2e/fixtures/dashboard-recovery.jsx', 'src/pages/DashboardSettings.jsx',
  ]),
});
export const WEEKLY_COVERAGE_QUALIFICATION_ID = 'rapid-481af9d956ad-weekly-coverage-qualification';
export const WEEKLY_COVERAGE_RELEASE = Object.freeze({
  releaseId: 'rapid-fed71a2ecb13-weekly-coverage',
  candidate: Object.freeze({
    sha: 'fed71a2ecb1309d5ffc3df148823ea45293bce6c',
    sourceDigest: '027e71f9577c6f01ed2ab1bf374528275bd3ede6cf8aa174826e892071cb3964',
    lockDigest: DASHBOARD_CLEAR_RELEASE.candidate.lockDigest,
  }),
  previous: Object.freeze({
    ...DASHBOARD_CLEAR_RELEASE.previous,
    sha: DASHBOARD_CLEAR_RELEASE.candidate.sha,
    deploymentId: 'dpl_4UPKPXeL2geA1NUSUQKuGkbKFe3P',
  }),
  paths: Object.freeze([
    'api/_missingNomBWeekly.js', 'e2e/missing-nom-b-weekly.spec.js', 'shared/nomBWeeklyCoverage.js',
    'src/pages/MissingNomBWeekly.jsx', 'tests/missingNomBMigration.test.js', 'tests/missingNomBWeekly.test.js',
  ]),
});


export const BUYER_SCOPE_QUALIFICATION_ID = 'rapid-fed71a2ecb13-buyer-scope-qualification';
export const BUYER_SCOPE_RELEASE = Object.freeze({
  releaseId: 'rapid-4d2ab811ab11-buyer-scope',
  candidate: Object.freeze({
    sha: '4d2ab811ab11e3a1b39d50f9e2411bf3b33eb522',
    sourceDigest: '28021a3eb98b3bcea96ee1bb7758500ddf7b4136771cb7ee858e4d45f5392468',
    lockDigest: WEEKLY_COVERAGE_RELEASE.candidate.lockDigest,
  }),
  previous: Object.freeze({
    ...WEEKLY_COVERAGE_RELEASE.previous,
    sha: WEEKLY_COVERAGE_RELEASE.candidate.sha,
    deploymentId: 'dpl_FTZkhSK1mNASxwauYyTDP6oCJQex',
  }),
  paths: Object.freeze(['api/_variableCharges.js', 'tests/variableChargeBuyerScope.test.js']),
});

export const WEEKLY_CUTOFF_QUALIFICATION_ID = 'rapid-4d2ab811ab11-weekly-cutoff-qualification';
export const WEEKLY_CUTOFF_RELEASE = Object.freeze({
  releaseId: 'rapid-be1a53cb3789-weekly-cutoff',
  candidate: Object.freeze({
    sha: 'be1a53cb3789788a352bd1b7d52b7749d6e0454b',
    sourceDigest: '7d2093b9e1a8dcb9f6eba9186a83afbcdf4304f83105bdf5c0c2abfdf783dc27',
    lockDigest: BUYER_SCOPE_RELEASE.candidate.lockDigest,
  }),
  previous: Object.freeze({
    ...BUYER_SCOPE_RELEASE.previous,
    sha: BUYER_SCOPE_RELEASE.candidate.sha,
    deploymentId: 'dpl_JBnHKVNeuP5PhoLSFv5jD7qFr9ib',
  }),
  paths: Object.freeze([
    'api/_hedgeDeskService.js',
    'api/_missingNomBWeekly.js',
    'api/_runtimeCache.js',
    'api/_variableCharges.js',
    'api/_workNotifications.js',
    'api/functions/[name].js',
    'e2e/missing-nom-b-weekly.spec.js',
    'shared/nomBWeeklyCoverage.js',
    'src/pages/MissingNomBWeekly.jsx',
    'tests/externalActionGates.test.js',
    'tests/marketsPreviewAccess.test.js',
    'tests/missingNomBWeekly.test.js',
    'tests/nomBWeeklyCutoff.test.js',
    'tests/runtimeCacheMemoryBounds.test.js',
    'tests/variableChargeQueueCounts.test.js',
    'tests/workNotificationAccess.test.js',
    'vercel.json',
  ]),
});

export const DIRECT_FILING_QUALIFICATION_ID = 'rapid-be1a53cb3789-direct-filing-qualification';
export const DIRECT_FILING_RELEASE = Object.freeze({
  releaseId: 'rapid-235374e02746-direct-filing',
  candidate: Object.freeze({
    sha: '235374e027467524f783e094ff99c7b89e138217',
    sourceDigest: '5118ca79be256915985520da4ef07cb3b71052c92592aafc87f55e9e3ad8b4c0',
    lockDigest: WEEKLY_CUTOFF_RELEASE.candidate.lockDigest,
  }),
  previous: Object.freeze({
    ...WEEKLY_CUTOFF_RELEASE.previous,
    sha: WEEKLY_CUTOFF_RELEASE.candidate.sha,
    deploymentId: 'dpl_5qC1NpN25bkbBqrmEwknujFudcXQ',
  }),
  paths: Object.freeze([
    'api/_missingNomBWeekly.js',
    'tests/missingNomBWeekly.test.js',
    'tests/nomBDirectFiling.test.js',
  ]),
});

export const FIXED_EXTRA_COST_QUALIFICATION_ID = 'rapid-235374e02746-fixed-extra-cost-qualification';
export const FIXED_EXTRA_COST_RELEASE = Object.freeze({
  releaseId: 'rapid-226cfb8a5b09-fixed-extra-cost-pnl',
  candidate: Object.freeze({
    sha: '226cfb8a5b0974f35bfb313970ab57f58376631a',
    sourceDigest: '84264fef0cd649dccd22cc2390ac5a4c85ad47d342eb17baa7ec8242d03719d1',
    lockDigest: DIRECT_FILING_RELEASE.candidate.lockDigest,
  }),
  previous: Object.freeze({
    ...DIRECT_FILING_RELEASE.previous,
    sha: DIRECT_FILING_RELEASE.candidate.sha,
    deploymentId: 'dpl_3qqXxpnXzCSytXYgHrhVD3bYxgo9',
  }),
  paths: Object.freeze(['api/functions/[name].js', 'tests/financialQuantity.test.js']),
});

export const REVIEWED_ROSTER_QUALIFICATION_ID = 'rapid-226cfb8a5b09-reviewed-roster-qualification';
export const REVIEWED_ROSTER_RELEASE = Object.freeze({
  releaseId: 'rapid-b1471db205ca-reviewed-roster',
  candidate: Object.freeze({
    sha: 'b1471db205ca1e09bf69b7ee9fde120dcc3b16ca',
    sourceDigest: '76c72587e05be0dbc254633ec54560fb5ee3e2ffbb08f77cb715b58efa9f739c',
    lockDigest: FIXED_EXTRA_COST_RELEASE.candidate.lockDigest,
  }),
  previous: Object.freeze({
    ...FIXED_EXTRA_COST_RELEASE.previous,
    sha: FIXED_EXTRA_COST_RELEASE.candidate.sha,
    deploymentId: 'dpl_H2RwQX5CbEnDv1W3JqUGjGgwBetM',
  }),
  paths: Object.freeze([
    'api/_missingNomBWeekly.js',
    'docs/missing-nom-b-weekly.md',
    'tests/missingNomBWeekly.test.js',
  ]),
});

export const ROUTINE_APP_HANDOVER_QUALIFICATION_ID = 'rapid-b1471db205ca-routine-app-handover-qualification';
export const ROUTINE_APP_HANDOVER_BASELINE = Object.freeze({
  ...REVIEWED_ROSTER_RELEASE.previous,
  sha: REVIEWED_ROSTER_RELEASE.candidate.sha,
  deploymentId: 'dpl_2PVRPty67WXvx9Gm7WD8tf9hu2Z2',
});

const backlogModules = Object.freeze([
  'admin', 'brokers', 'buyer_invoices', 'buyers_administrator', 'cashflow_forecast', 'dashboard',
  'disputes', 'email_router', 'hedge_desk', 'incoming_payments', 'markets', 'master_contracts',
  'pnl', 'review', 'settings', 'special_terms', 'unofficial_compensation',
]);

export const ORDINARY_REPORTER_QUALIFICATION_ID = 'rapid-cc713f3aadd2-ordinary-reporter-qualification';

export const ordinaryAppReporterPaths = Object.freeze([
  'api/_marketIntelligenceTrading.js',
  'tests/marketFallbackCalendarParity.test.js',
  'tests/marketYearBoundaryFallback.test.js',
]);

export function ordinaryAppReporterReleaseId(sha) {
  return `rapid-${sha.slice(0, 12)}-ordinary-app`;
}

export function isOrdinaryAppReporterContinuation(manifest) {
  const sha = manifest?.candidate?.sha;
  return usesTradeFxDedicatedReporter(manifest) && /^[a-f0-9]{40}$/u.test(sha || '')
    && manifest.releaseId === ordinaryAppReporterReleaseId(sha);
}

export function isRoutineAppReporterContinuation(manifest) {
  const sha = manifest?.candidate?.sha;
  return usesTradeFxDedicatedReporter(manifest) && /^[a-f0-9]{40}$/u.test(sha || '')
    && matchesRoutineRelease(sha, manifest.releaseId);
}

export function isOutlookStartupContinuation(manifest) {
  return manifest?.candidate?.sha === outlookStartupRelease.candidate.sha
    && isRoutineAppReporterContinuation(manifest) && routineReporterScope(manifest.paths) === outlookStartupScope;
}

export function requiresDashboardExpectedProfitSmoke(manifest) {
  return isRoutineAppReporterContinuation(manifest) && routineReporterScope(manifest.paths) === 'dashboard-expected-profit';
}

export function requiresWorkNotificationsSmoke(manifest) {
  return isRoutineAppReporterContinuation(manifest) && routineReporterScope(manifest.paths) === 'work-notification-actions';
}

export function requiresDashboardSelectedYearSmoke(manifest) {
  return isRoutineAppReporterContinuation(manifest) && routineReporterScope(manifest.paths) === 'dashboard-selected-year';
}

export function requiresDashboardGpAxisSmoke(manifest) {
  return isRoutineAppReporterContinuation(manifest)
    && ['dashboard-gp-axis', 'dashboard-december-reconciliation'].includes(routineReporterScope(manifest.paths));
}

export const weeklyActivationPaths = Object.freeze([
  'api/_handlerPolicyRegistry.js',
  'api/_missingNomBWeekly.js',
  'api/functions/[name].js',
  'tests/missingNomBWeeklyRuntimeProof.test.js',
]);

export function weeklyActivationReleaseId(sha) {
  return `rapid-${sha.slice(0,12)}-nom-b-weekly-activation-v1`;
}

export function isNomBWeeklyActivationContinuation(manifest) {
  const sha = manifest?.candidate?.sha;
  return manifest?.runtimeProfile === TRADE_FX_DEDICATED_REPORTER_PROFILE && /^[a-f0-9]{40}$/u.test(sha || '')
    && manifest.releaseId === weeklyActivationReleaseId(sha);
}

const reporterHandoverAnchors = new Map([
  [ROUTINE_APP_HANDOVER_QUALIFICATION_ID, [REVIEWED_ROSTER_RELEASE.candidate, ROUTINE_APP_HANDOVER_BASELINE, 'ROUTINE_APP']],
  [REVIEWED_ROSTER_QUALIFICATION_ID, [FIXED_EXTRA_COST_RELEASE.candidate, REVIEWED_ROSTER_RELEASE.previous, 'REVIEWED_ROSTER']],
  [FIXED_EXTRA_COST_QUALIFICATION_ID, [DIRECT_FILING_RELEASE.candidate, FIXED_EXTRA_COST_RELEASE.previous, 'FIXED_EXTRA_COST']],
  [DIRECT_FILING_QUALIFICATION_ID, [WEEKLY_CUTOFF_RELEASE.candidate, DIRECT_FILING_RELEASE.previous, 'DIRECT_FILING']],
  [WEEKLY_CUTOFF_QUALIFICATION_ID, [BUYER_SCOPE_RELEASE.candidate, WEEKLY_CUTOFF_RELEASE.previous, 'WEEKLY_CUTOFF']],
  [BUYER_SCOPE_QUALIFICATION_ID, [WEEKLY_COVERAGE_RELEASE.candidate, BUYER_SCOPE_RELEASE.previous, 'BUYER_SCOPE']],
  [WEEKLY_COVERAGE_QUALIFICATION_ID, [DASHBOARD_CLEAR_RELEASE.candidate, WEEKLY_COVERAGE_RELEASE.previous, 'WEEKLY_COVERAGE']],
  [DASHBOARD_CLEAR_QUALIFICATION_ID, [WEEKLY_OUTCOME_RELEASE.candidate, DASHBOARD_CLEAR_RELEASE.previous, 'DASHBOARD_CLEAR']],
  [WEEKLY_OUTCOME_QUALIFICATION_ID, [BACKLOG_APP_REPORTER_RELEASE.candidate, WEEKLY_OUTCOME_RELEASE.previous, 'WEEKLY_OUTCOME']],
  [BACKLOG_APP_QUALIFICATION_ID, [AUTOMATION_REPORTER_RELEASE.candidate, INVOICE_ACCEPTANCE_LIVE, 'BACKLOG_APP']],
  [ROUTINE_CLEANUP_QUALIFICATION_ID, [AUTOMATION_REPORTER_RELEASE.candidate, INVOICE_ACCEPTANCE_LIVE, 'ROUTINE_CLEANUP']],
  [INVOICE_ACCEPTANCE_QUALIFICATION_ID, [AUTOMATION_REPORTER_RELEASE.candidate, INVOICE_ACCEPTANCE_LIVE, 'INVOICE_ACCEPTANCE']],
  [AUTOMATION_QUALIFICATION_ID, [AUTOMATION_LIVE_SOURCE, AUTOMATION_REPORTER_RELEASE.previous, 'AUTOMATION']],
  [ORDINARY_REPORTER_QUALIFICATION_ID, [RELEASE_LIST_REPORTER_RELEASE.candidate, ROUTINE_SPEED_LIVE, 'ORDINARY_REPORTER']],
  [ROUTINE_SPEED_QUALIFICATION_ID, [RELEASE_LIST_REPORTER_RELEASE.candidate, ROUTINE_SPEED_LIVE, 'ROUTINE_SPEED']],
  [RELEASE_LIST_CONTROLLER_QUALIFICATION_ID, [CIA_REPORTER_RELEASE.candidate, RELEASE_LIST_REPORTER_RELEASE.previous, 'RELEASE_LIST']],
  [CIA_REPORTER_CONTROLLER_QUALIFICATION_ID, [NOM_B_WEEKLY_REPORTER_RELEASE.candidate, PROFORMA_DATE_CONTROLLER_LIVE, 'CIA_REPORTER']],
  [CORRECTED_PDF_PRODUCTION_QUALIFICATION_ID, [NOM_B_WEEKLY_REPORTER_RELEASE.candidate, PROFORMA_DATE_CONTROLLER_LIVE, 'CORRECTED_PDF_PRODUCTION']],
  [PROFORMA_LIFECYCLE_DEVEE_QUALIFICATION_ID, [NOM_B_WEEKLY_REPORTER_RELEASE.candidate, PROFORMA_DATE_CONTROLLER_LIVE, 'PROFORMA_LIFECYCLE_DEVEE']],
  [PROFORMA_LIFECYCLE_PROMOTION_QUALIFICATION_ID, [NOM_B_WEEKLY_REPORTER_RELEASE.candidate, PROFORMA_DATE_CONTROLLER_LIVE, 'PROFORMA_LIFECYCLE_PROMOTION']],
  [PROFORMA_LIFECYCLE_QAT_RECOVERY_QUALIFICATION_ID, [NOM_B_WEEKLY_REPORTER_RELEASE.candidate, PROFORMA_DATE_CONTROLLER_LIVE, 'PROFORMA_LIFECYCLE_QAT_RECOVERY']],
  [SALESFORCE_METADATA_CONTROLLER_QUALIFICATION_ID, [NOM_B_WEEKLY_REPORTER_RELEASE.candidate, PROFORMA_DATE_CONTROLLER_LIVE, 'SALESFORCE_METADATA']],
  [SALESFORCE_METADATA_REPORT_RECOVERY_QUALIFICATION_ID, [NOM_B_WEEKLY_REPORTER_RELEASE.candidate, PROFORMA_DATE_CONTROLLER_LIVE, 'SALESFORCE_METADATA_REPORT_RECOVERY']],
  [SALESFORCE_METADATA_EVIDENCE_QUALIFICATION_ID, [NOM_B_WEEKLY_REPORTER_RELEASE.candidate, PROFORMA_DATE_CONTROLLER_LIVE, 'SALESFORCE_METADATA_EVIDENCE']],
  [SALESFORCE_ROUTINE_DEFAULT_QUALIFICATION_ID, [NOM_B_WEEKLY_REPORTER_RELEASE.candidate, PROFORMA_DATE_CONTROLLER_LIVE, 'SALESFORCE_ROUTINE_DEFAULT']],
  [MAYSHEN_PERMISSION_READBACK_QUALIFICATION_ID, [NOM_B_WEEKLY_REPORTER_RELEASE.candidate, PROFORMA_DATE_CONTROLLER_LIVE, 'MAYSHEN_PERMISSION_READBACK']],
  [DOLPHIN_CONTROLLER_QUALIFICATION_ID, [MONTHLY_OFFICE_REPORTER_RELEASE.candidate, DOLPHIN_REPORTER_RELEASE.previous, 'DOLPHIN']],
  [DASHBOARD_CONTROLLER_QUALIFICATION_ID, [DOLPHIN_REPORTER_RELEASE.candidate, DASHBOARD_REPORTER_RELEASE.previous, 'DASHBOARD']],
  [DASHBOARD_RECOVERY_CONTROLLER_QUALIFICATION_ID, [DOLPHIN_REPORTER_RELEASE.candidate, DASHBOARD_REPORTER_RELEASE.previous, 'DASHBOARD_RECOVERY']],
  [NOM_B_CONTROLLER_QUALIFICATION_ID, [DASHBOARD_REPORTER_RELEASE.candidate, NOM_B_WEEKLY_REPORTER_RELEASE.previous, 'NOM_B']],
  [PROFORMA_PDF_PRODUCTION_CONTROLLER_QUALIFICATION_ID, [NOM_B_WEEKLY_REPORTER_RELEASE.candidate, PROFORMA_DATE_CONTROLLER_LIVE, 'PROFORMA_PDF_PRODUCTION']],
  [PROFORMA_PDF_FIXTURE_RECOVERY_QUALIFICATION_ID, [NOM_B_WEEKLY_REPORTER_RELEASE.candidate, PROFORMA_DATE_CONTROLLER_LIVE, 'PROFORMA_PDF_FIXTURE_RECOVERY']],
  [PROFORMA_PDF_QAT_CONTROLLER_QUALIFICATION_ID, [NOM_B_WEEKLY_REPORTER_RELEASE.candidate, PROFORMA_DATE_CONTROLLER_LIVE, 'PROFORMA_PDF_QAT']],
  [PROFORMA_DATE_CONTROLLER_QUALIFICATION_ID, [NOM_B_WEEKLY_REPORTER_RELEASE.candidate, PROFORMA_DATE_CONTROLLER_LIVE, 'PROFORMA_DATE']],
]);

// This transition is limited to the reviewed pilot source, migration and live predecessor.
export const TERMS_PILOT_RELEASE = Object.freeze({
  "releaseId": "rapid-1fc5a12704c3-terms-pilot-surface",
  "candidate": {
    "sha": "1fc5a12704c32cecacb28d74787c5bb66263a00d",
    "sourceDigest": "f3ad022119deeed7134db5ec4bb9a8bd1cc4664cd662f13aa8834c627027c4de",
    "lockDigest": "f74798f4d7b49a29d92341fe41346c5caaedbe4cf116e6218ab8d97f93e7ce23"
  },
  "previous": {
    "sha": "4a288be0f78cbdcb8365542bc6380ef915a743b7",
    "deploymentId": "dpl_kBUka6ZwKGeLZwQnY9wGPM4CWgVp",
    "schemaDigest": "40853e288704288e4c9830b3382b4a049fcd5686ac2e34f73a8f6d22b88b8ca5",
    "configurationDigest": "b7ea5dc24123760d682e20c7bcace894ab79ac2eb95081029a60fc1b746a708e"
  },
  "paths": [
    "api/_graphEmail.js",
    "api/_handlerPolicyRegistry.js",
    "api/_termsDocuments.js",
    "api/_termsHandlers.js",
    "api/_termsManagement.js",
    "api/_termsOutlook.js",
    "api/_termsWorkflow.js",
    "api/functions/[name].js",
    "docs/terms-management-pilot.md",
    "package-lock.json",
    "package.json",
    "scripts/check-terms-desktop.mjs",
    "scripts/lib/rapid-release/contract.mjs",
    "scripts/lib/rapid-release/normal-role-readers.mjs",
    "src/App.jsx",
    "src/components/Layout.jsx",
    "src/components/terms/ReviewParts.jsx",
    "src/components/terms/TermsTools.jsx",
    "src/lib/AuthContext.jsx",
    "src/lib/authModules.js",
    "src/lib/workspaceStandards.js",
    "src/pages/TermsManagement.jsx",
    "supabase/migrations/20261216000100_terms_management.sql",
    "tests/externalActionGates.test.js",
    "tests/rapidReleaseSmoke.test.js",
    "tests/termsDocuments.test.js",
    "tests/termsWorkflow.test.js",
    "vercel.json"
  ]
});
const pilotPrerequisites = {
  "adapter": "terms-pilot-migration",
  "adapterDigest": "cd83c36e12f151375b43d0c3fd1dc47e0b9384090ddc6e131818c956aa3bd625",
  "plan": {
    "migrations": [
      {
        "path": "supabase/migrations/20261216000100_terms_management.sql",
        "digest": "172b8ec0733dc1bf9f90a9e0b97fe41f9988f3d18cb3030e9fd363da27364d41"
      }
    ],
    "deferSchemaDependentSmoke": true,
    "deferredModules": [
      "terms_management"
    ],
    "bootstrapFingerprint": "ce14d6c583add9ea1e435191f0f48036e0f1fdde2f2dd480ba9f5494efaa1a9d"
  }
};
const pilotModules = ["admin", "brokers", "buyer_invoices", "buyers_administrator", "cashflow_forecast", "dashboard", "disputes", "email_router", "hedge_desk", "incoming_payments", "markets", "master_contracts", "pnl", "review", "settings", "special_terms", "terms_management", "unofficial_compensation"];
export function isTermsPilot(manifest) {
  return matchesReporterContinuation(manifest, TERMS_PILOT_RELEASE);
}

export const EMAIL_ROUTER_DESTINATION_QUALIFICATION_ID = 'rapid-1fc5a12704c3-email-router-handover-qualification';
export const EMAIL_ROUTER_DESTINATION_PREREQUISITES = Object.freeze({
  "adapter": "email-router-destination-migration",
  "adapterDigest": "292421b7d7461c739467aedc4c1c01894c5fee85c9a0cf1ce0b38978a60af849",
  "plan": {
    "migrations": [
      {
        "path": "supabase/migrations/20261216103000_emailrouter_destination_checks.sql",
        "digest": "698457261beadf04262baf05b99170ebc0e18c8808e3af8a014b830fa62ca161",
        "transactionEnvelope": true
      }
    ]
  }
});
export const EMAIL_ROUTER_DESTINATION_RELEASE = Object.freeze({
  "releaseId": "rapid-484bf019ff47-email-router-destination",
  "candidate": {
    "sha": "484bf019ff475d0b580965c84e8af38de7f6cbdb",
    "sourceDigest": "10fe2832f73462f23cd8f1489c0392f97db83532f78215a6e67f8afecdb6adb2",
    "lockDigest": "f74798f4d7b49a29d92341fe41346c5caaedbe4cf116e6218ab8d97f93e7ce23"
  },
  "previous": {
    "sha": "1fc5a12704c32cecacb28d74787c5bb66263a00d",
    "deploymentId": "dpl_9xC96gUbjxkAu6qA1jj5T1qinNie",
    "configurationDigest": "b7ea5dc24123760d682e20c7bcace894ab79ac2eb95081029a60fc1b746a708e",
    "schemaDigest": "40853e288704288e4c9830b3382b4a049fcd5686ac2e34f73a8f6d22b88b8ca5"
  },
  "paths": [
    "scripts/verify-migrations.mjs",
    "supabase/migrations/20261216103000_emailrouter_destination_checks.sql"
  ]
});
export function isEmailRouterDestinationContinuation(manifest) {
  return matchesReporterContinuation(manifest, EMAIL_ROUTER_DESTINATION_RELEASE);
}

reporterHandoverAnchors.set(EMAIL_ROUTER_DESTINATION_QUALIFICATION_ID,
  [TERMS_PILOT_RELEASE.candidate, EMAIL_ROUTER_DESTINATION_RELEASE.previous, 'EMAIL_ROUTER_DESTINATION']);


export const AI_MODEL_CATALOG_QUALIFICATION_ID = "rapid-484bf019ff47-ai-model-catalog-handover-qualification";
export const AI_MODEL_CATALOG_REAUTH_QUALIFICATION_ID = 'rapid-484bf019ff47-ai-model-catalog-reauth-qualification';
export const AI_MODEL_CATALOG_PREREQUISITES = Object.freeze({
  "adapter": "ai-model-catalog-migration",
  "adapterDigest": "889f6775160179e65a3d725f22cc5208614c1af5b841fee749dbde74626911cd",
  "plan": {
    "migrations": [
      {
        "path": "supabase/migrations/20261216103100_ai_model_catalog.sql",
        "digest": "2babfe5935c72b085ae1655d4385e9941e123e542abc937b1f95c865f0487635",
        "transactionEnvelope": true
      }
    ]
  }
});
export const AI_MODEL_CATALOG_RELEASE = Object.freeze({
  "releaseId": "rapid-9802a2e589af-ai-model-catalog",
  "candidate": {
    "sha": "9802a2e589af5a815ee3726910ac7dff470fc571",
    "sourceDigest": "0895d3f19425d51d74267d1a62b32fb7b64e117468825ab7ea1d867b3023537a",
    "lockDigest": "f74798f4d7b49a29d92341fe41346c5caaedbe4cf116e6218ab8d97f93e7ce23"
  },
  "previous": {
    "configurationDigest": "b7ea5dc24123760d682e20c7bcace894ab79ac2eb95081029a60fc1b746a708e",
    "schemaDigest": "40853e288704288e4c9830b3382b4a049fcd5686ac2e34f73a8f6d22b88b8ca5",
    "sha": "484bf019ff475d0b580965c84e8af38de7f6cbdb",
    "deploymentId": "dpl_6yVAB5HaSiUwysQeh95cZz18bbw1"
  },
  "paths": [
    "api/_aiModelRouting.js",
    "api/_dashboardAi.js",
    "api/_marketAssistant.js",
    "api/_openAiResponses.js",
    "api/functions/[name].js",
    "docs/ai-model-routing.md",
    "e2e/ai-routing.spec.js",
    "shared/aiModelCatalog.js",
    "src/components/markets/MarketAssistantSettings.jsx",
    "src/components/settings/AiModelSettingsCard.jsx",
    "src/components/settings/SettingsAiModels.jsx",
    "src/lib/datedReleaseNotes.js",
    "src/pages/Settings.jsx",
    "supabase/migrations/20261216103100_ai_model_catalog.sql",
    "tests/aiModelAccess.test.js",
    "tests/aiModelRouting.test.js",
    "tests/aiModelRoutingDatabase.test.js",
    "tests/dashboardAi.test.js",
    "tests/marketAssistant.test.js"
  ]
});

export function isAiModelCatalogContinuation(manifest) {
  return matchesReporterContinuation(manifest, AI_MODEL_CATALOG_RELEASE);
}

export const BUYER_INVOICE_OVERDUE_QUALIFICATION_ID = 'rapid-9802a2e589af-buyer-invoice-overdue-qualification';
export const AI_MODEL_CATALOG_LIVE = Object.freeze({
  sha: AI_MODEL_CATALOG_RELEASE.candidate.sha,
  deploymentId: 'dpl_33XJ9zwKNn8EMWeV4VFaBNvJ5p5d',
  configurationDigest: AI_MODEL_CATALOG_RELEASE.previous.configurationDigest,
  schemaDigest: '6d64f30a58140107514b69d2fb196ad7aeff49209b8a81be477586adbfb4b67e',
});

export function isBuyerInvoiceOverdueContinuation(manifest) {
  return isRoutineAppReporterContinuation(manifest) && routineReporterScope(manifest.paths) === 'buyer-invoice-overdue';
}

function isOutlookTermsRecovery(manifest) {
  return manifest?.releaseId === outlookTermsRecoveryId && isRoutineAppReporterContinuation(manifest)
    && routineReporterScope(manifest.paths) === 'outlook-hosted-nom-b';
}

function isOutlookNativeHandoffFix(manifest) {
  return outlookNativeHandoffBaselines.has(manifest?.candidate?.sha)
    && isRoutineAppReporterContinuation(manifest)
    && routineReporterScope(manifest.paths) === 'outlook-native-handoff-fix';
}

export const BIMCO_PREFILL_BASELINE = Object.freeze({
  sha: '7609aed6194e06cd1d8513f5fb37d21e14233587',
  deploymentId: 'dpl_72TWpro2VeM8KP5wrwC5dLUpv4Fr',
  configurationDigest: AI_MODEL_CATALOG_LIVE.configurationDigest,
  schemaDigest: AI_MODEL_CATALOG_LIVE.schemaDigest,
});

function isBimcoReview(manifest) {
  return ['bimco-prefill', 'bimco-priority'].includes(routineReporterScope(manifest?.paths)) && isRoutineAppReporterContinuation(manifest);
}

function isVariableChargeBdnDelivery(manifest) {
  return routineReporterScope(manifest?.paths) === 'variable-charge-bdn-delivery'
    && isRoutineAppReporterContinuation(manifest);
}

function isDecemberDashboardPilotRecovery(manifest) {
  return manifest?.releaseId === decemberDashboardPilotRecoveryId && isRoutineAppReporterContinuation(manifest)
    && routineReporterScope(manifest.paths) === 'dashboard-december-reconciliation';
}

export function isDashboardSelectedYearLineageRecovery(manifest) {
  return manifest?.releaseId === dashboardSelectedYearLineageRecoveryId
    && requiresDashboardSelectedYearSmoke(manifest);
}

function isKenNomBWeeklyContinuation(manifest) {
  return routineReporterScope(manifest?.paths) === 'nom-b-weekly-ken-ito' && isRoutineAppReporterContinuation(manifest);
}

function isDisabledNomBFilingClient(manifest) {
  const scope = routineReporterScope(manifest?.paths);
  return alignedNomBPilotStages.some(release => scope === release.scope || manifest?.candidate?.sha === release.candidate.sha
    || manifest?.releaseId === routineReporterReleaseId(release.candidate.sha))
    || scope === 'nom-b-disabled-filing-client' || scope === nomBDisabledFilingHongKong.scope || scope === nomBPairedPilotStage.scope
    || manifest?.candidate?.sha === nomBPairedPilotStage.candidate.sha
    || manifest?.releaseId === routineReporterReleaseId(nomBPairedPilotStage.candidate.sha);
}

function isPortClearanceCurrencyEvidence(manifest) {
  return routineReporterScope(manifest?.paths) === 'port-clearance-currency-evidence' && isRoutineAppReporterContinuation(manifest);
}

function isHkItemizedVariableCharges(manifest) {
  return routineReporterScope(manifest?.paths) === 'hk-itemized-variable-charges' && isRoutineAppReporterContinuation(manifest);
}

function isVariableChargeGmEditor(manifest) {
  return routineReporterScope(manifest?.paths) === 'variable-charge-gm-editor' && isRoutineAppReporterContinuation(manifest);
}

export function carriesTermsPilot(manifest) {
  return isPortClearanceCurrencyEvidence(manifest) || isHkItemizedVariableCharges(manifest) || isVariableChargeGmEditor(manifest) || isDisabledNomBFilingClient(manifest) || isDashboardSelectedYearLineageRecovery(manifest) || isTermsPilot(manifest) || isEmailRouterDestinationContinuation(manifest)
    || isAiModelCatalogContinuation(manifest) || isBuyerInvoiceOverdueContinuation(manifest)
    || isOutlookTermsRecovery(manifest) || isOutlookNativeHandoffFix(manifest) || isBimcoReview(manifest)
    || isVariableChargeBdnDelivery(manifest) || isVariableChargePairedGmContinuation(manifest) || usesContractRegister(manifest) || isPostInvoiceGmReasonContinuation(manifest)
    || isDecemberDashboardPilotRecovery(manifest) || isOutlookStartupContinuation(manifest) || isKenNomBWeeklyContinuation(manifest) || isPendingTraderContinuation(manifest);
}

export function assertOutlookTermsPilotDeployment(manifest, deployment) {
  if (isIssuedReceivableFollowup(manifest) || isGmDirectChargeReview(manifest) || isHkAgentChargeReview(manifest) || isAlignedNomBPilotStage(manifest) || isDisabledAfterReview(manifest) || isExceptionReviewRelease(manifest) || isRenewalScheduler(manifest) || (isContractRegister(manifest) && deployment.id !== manifest.previous.deploymentId))
    enforce(Array.isArray(deployment.env) && deployment.env.includes('FCOS_CONTRACT_REGISTER'), 'CONTRACT_REGISTER_DISABLED');
  if ((!isPortClearanceCurrencyEvidence(manifest) && !isHkItemizedVariableCharges(manifest) && !isVariableChargeGmEditor(manifest) && !isDisabledNomBFilingClient(manifest) && !isDashboardSelectedYearLineageRecovery(manifest) && !isOutlookTermsRecovery(manifest) && !isOutlookNativeHandoffFix(manifest) && !isBimcoReview(manifest)
    && !isVariableChargeBdnDelivery(manifest) && !isVariableChargePairedGmContinuation(manifest) && !usesContractRegister(manifest) && !isPostInvoiceGmReasonContinuation(manifest)
    && !isDecemberDashboardPilotRecovery(manifest) && !isOutlookStartupContinuation(manifest) && !isKenNomBWeeklyContinuation(manifest) && !isPendingTraderContinuation(manifest))
    || (deployment.meta?.githubCommitSha !== manifest.candidate.sha
    && deployment.id !== manifest.previous.deploymentId)) return;
  enforce(Array.isArray(deployment.env) && ['FCOS_TERMS_MODE', 'FCOS_TERMS_MANAGER_SHA256'].every(key => deployment.env.includes(key)),
    'OUTLOOK_TERMS_PILOT_DEPLOYMENT_MISMATCH');
}

reporterHandoverAnchors.set(AI_MODEL_CATALOG_QUALIFICATION_ID,
  [EMAIL_ROUTER_DESTINATION_RELEASE.candidate, AI_MODEL_CATALOG_RELEASE.previous, 'AI_MODEL_CATALOG']);
reporterHandoverAnchors.set(AI_MODEL_CATALOG_REAUTH_QUALIFICATION_ID,
  [EMAIL_ROUTER_DESTINATION_RELEASE.candidate, AI_MODEL_CATALOG_RELEASE.previous, 'AI_MODEL_CATALOG_REAUTH']);
reporterHandoverAnchors.set(BUYER_INVOICE_OVERDUE_QUALIFICATION_ID,
  [AI_MODEL_CATALOG_RELEASE.candidate, AI_MODEL_CATALOG_LIVE, 'BUYER_INVOICE_OVERDUE']);

export const OUTLOOK_DEVEE_PILOT_QUALIFICATION_ID = 'rapid-5add24401aa3-outlook-devee-pilot-qualification';
export const OUTLOOK_DEVEE_PILOT_LIVE = Object.freeze({
  sha: '5add24401aa36a144452a3df217db0864ca150ce',
  deploymentId: 'dpl_DAeKJVGCRoGFrx96PnbYW79ri3TP',
  configurationDigest: AI_MODEL_CATALOG_LIVE.configurationDigest,
  schemaDigest: AI_MODEL_CATALOG_LIVE.schemaDigest,
});
reporterHandoverAnchors.set(OUTLOOK_DEVEE_PILOT_QUALIFICATION_ID, [Object.freeze({
  sha: OUTLOOK_DEVEE_PILOT_LIVE.sha,
  sourceDigest: 'be5211c8f60aa40766eb8e7137e4a72657e8df24152b6cded14b4130774a9396',
  lockDigest: 'f74798f4d7b49a29d92341fe41346c5caaedbe4cf116e6218ab8d97f93e7ce23',
}), OUTLOOK_DEVEE_PILOT_LIVE, 'OUTLOOK_DEVEE_PILOT']);

export const OUTLOOK_NATIVE_HANDOFF_LIVE = Object.freeze({
  sha: '7609aed6194e06cd1d8513f5fb37d21e14233587',
  deploymentId: 'dpl_72TWpro2VeM8KP5wrwC5dLUpv4Fr',
  configurationDigest: OUTLOOK_DEVEE_PILOT_LIVE.configurationDigest,
  schemaDigest: OUTLOOK_DEVEE_PILOT_LIVE.schemaDigest,
});
export const OUTLOOK_NATIVE_HANDOFF_QUALIFICATION_ID = 'rapid-7609aed6194e-outlook-native-handoff-qualification';
const outlookNativeHandoffSource = Object.freeze({
  sha: OUTLOOK_NATIVE_HANDOFF_LIVE.sha,
  sourceDigest: '1e1946c4ed5b9d5cd5a90b7b258684b6d857cc994b763cd3b67ef203ee32b79d',
  lockDigest: 'f74798f4d7b49a29d92341fe41346c5caaedbe4cf116e6218ab8d97f93e7ce23',
});
reporterHandoverAnchors.set(OUTLOOK_NATIVE_HANDOFF_QUALIFICATION_ID,
  [outlookNativeHandoffSource, OUTLOOK_NATIVE_HANDOFF_LIVE, 'OUTLOOK_NATIVE_HANDOFF']);

export const OUTLOOK_AFTER_BIMCO_LIVE = Object.freeze({
  ...OUTLOOK_NATIVE_HANDOFF_LIVE,
  sha: '7541a95c7ea7d62a1bd1fd4c2eed6c5c78a8d1b3',
  deploymentId: 'dpl_7fH8G4odHehejDHr2SGorZTq4Nmc',
});
export const BIMCO_PRIORITY_LIVE = Object.freeze({
  ...OUTLOOK_AFTER_BIMCO_LIVE,
  sha: '68f709ee89bb002eb5e75bc378c07d1bfb057dac',
  deploymentId: 'dpl_9VAEfHcEjX6pKHARkpmEDW4QmUAy',
});
export const OUTLOOK_AFTER_BIMCO_QUALIFICATION_ID = 'rapid-7541a95c7ea7-outlook-native-handoff-qualification';
const outlookAfterBimcoSource = Object.freeze({
  sha: OUTLOOK_AFTER_BIMCO_LIVE.sha,
  sourceDigest: 'd8c2ca0ed1b521806c8e60055d64f52319b209361e4a056b89ca2b7ce2b2e217',
  lockDigest: outlookNativeHandoffSource.lockDigest,
});
reporterHandoverAnchors.set(OUTLOOK_AFTER_BIMCO_QUALIFICATION_ID,
  [outlookAfterBimcoSource, OUTLOOK_AFTER_BIMCO_LIVE, 'OUTLOOK_AFTER_BIMCO']);
export const ELEKTRA_BDN_LIVE = Object.freeze({
  ...OUTLOOK_AFTER_BIMCO_LIVE,
  sha: '68f709ee89bb002eb5e75bc378c07d1bfb057dac',
  deploymentId: 'dpl_9VAEfHcEjX6pKHARkpmEDW4QmUAy',
});
const elektraBdnLiveSource = Object.freeze({
  ...outlookAfterBimcoSource, sha: ELEKTRA_BDN_LIVE.sha,
  sourceDigest: '1f81ffa39147f12b2b7218682affb650708e3ab8e2615977689349f1b17e37dd',
});
export const ELEKTRA_BDN_CONTROLLER_QUALIFICATION_ID = 'rapid-68f709ee89bb-elektra-bdn-controller-qualification';
reporterHandoverAnchors.set(ELEKTRA_BDN_CONTROLLER_QUALIFICATION_ID,
  [elektraBdnLiveSource, ELEKTRA_BDN_LIVE, 'ELEKTRA_BDN']);
export const OUTLOOK_DEVEE_BASELINE_QUALIFICATION_ID = 'rapid-68f709ee89bb-outlook-devee-baseline-qualification';
reporterHandoverAnchors.set(OUTLOOK_DEVEE_BASELINE_QUALIFICATION_ID,
  [elektraBdnLiveSource, ELEKTRA_BDN_LIVE, 'OUTLOOK_DEVEE_BASELINE']);

const variableChargePairedGmPrevious = Object.freeze({
  ...ELEKTRA_BDN_LIVE,
  sha: '65878ea1e33af6fec0c59a0bcf748ccc51c6fbc3',
  deploymentId: 'dpl_CozFr1Y2md5cNF7ycNM6m9Y4RAVF',
});
export const VARIABLE_CHARGE_PAIRED_GM_HANDOVER_QUALIFICATION_ID = 'rapid-65878ea1e33a-variable-charge-paired-gm-qualification';
const variableChargePairedGmHandoverSource = Object.freeze({
  sha: variableChargePairedGmPrevious.sha,
  sourceDigest: 'e2e885ed18a289b3d8e6922e9fb48a6314a4fbd2e93837c13cb70c20252bc36c',
  lockDigest: elektraBdnLiveSource.lockDigest,
});
reporterHandoverAnchors.set(VARIABLE_CHARGE_PAIRED_GM_HANDOVER_QUALIFICATION_ID,
  [variableChargePairedGmHandoverSource, variableChargePairedGmPrevious, 'VARIABLE_CHARGE_PAIRED_GM']);

export const VARIABLE_CHARGE_PAIRED_GM_AUDIT_QUALIFICATION_ID = 'rapid-65878ea1e33a-variable-charge-gm-audit-qualification';
reporterHandoverAnchors.set(VARIABLE_CHARGE_PAIRED_GM_AUDIT_QUALIFICATION_ID,
  [variableChargePairedGmHandoverSource, variableChargePairedGmPrevious, 'VARIABLE_CHARGE_PAIRED_GM_AUDIT']);

export const VARIABLE_CHARGE_PAIRED_GM_SCHEMA_ORDER_QUALIFICATION_ID = 'rapid-65878ea1e33a-variable-charge-gm-schema-order-qualification';
reporterHandoverAnchors.set(VARIABLE_CHARGE_PAIRED_GM_SCHEMA_ORDER_QUALIFICATION_ID,
  [variableChargePairedGmHandoverSource, variableChargePairedGmPrevious, 'VARIABLE_CHARGE_PAIRED_GM_SCHEMA_ORDER']);

export const VARIABLE_CHARGE_PAIRED_GM_PREREQUISITES = Object.freeze({
  adapter: 'variable-charge-paired-gm-migration',
  adapterDigest: 'aae2c71fb2fef6fcab30e550cdd4d2200c59f76623b9926b4220e24df2852e56',
  plan: {
    migrations: [{
      path: 'supabase/migrations/20261218080000_variable_charge_paired_gm_review.sql',
      digest: '6d52c4dc52e7e9ccb20c5e660b9ce505c74361b2ac46bf4a2046e8ca3829e247',
    }],
  },
});

const variableChargePairedGmOriginalReleaseId = 'rapid-59882ea38f60-variable-charge-paired-gm';
export const VARIABLE_CHARGE_PAIRED_GM_RELEASE = Object.freeze({
  releaseId: variableChargePairedGmOriginalReleaseId + '-schema-order',
  candidate: {
    sha: '59882ea38f608fe89ee5cd234f34ce631dee1e4b',
    sourceDigest: '7c4075aa2684f347ea08bccdf509dd5e4a0b6605f6f9168e43a002f4c274c753',
    lockDigest: elektraBdnLiveSource.lockDigest,
  },
  previous: variableChargePairedGmPrevious,
  paths: [
    'api/_handlerPolicyRegistry.js',
    'api/_variableCharges.js',
    'api/functions/[name].js',
    'e2e/fixtures/variable-charge-review.jsx',
    'e2e/variable-charge-review.spec.js',
    'src/components/payments/VariableCharges.jsx',
    'src/lib/variableChargeRules.js',
    'supabase/migrations/20261218080000_variable_charge_paired_gm_review.sql',
    'tests/variableChargePairedWrites.test.js',
    'tests/variableChargeRules.test.js',
    'tests/variableChargesMigration.test.js',
  ],
});

export const ELEKTRA_POST_DOLPHIN_QUALIFICATION_ID = 'rapid-59882ea38f60-elektra-recovery-qualification';
export const ELEKTRA_POST_DOLPHIN_LIVE = Object.freeze({
  ...variableChargePairedGmPrevious,
  sha: VARIABLE_CHARGE_PAIRED_GM_RELEASE.candidate.sha,
  deploymentId: 'dpl_EginhULoywpS1TgFZ4qWgNpw29E2',
  schemaDigest: '8b67ddf96f3fdbc0aa34960065281e8940a9d97eda1a62757b33703d3002da0a',
});
reporterHandoverAnchors.set(ELEKTRA_POST_DOLPHIN_QUALIFICATION_ID,
  [VARIABLE_CHARGE_PAIRED_GM_RELEASE.candidate, ELEKTRA_POST_DOLPHIN_LIVE, 'ELEKTRA_POST_DOLPHIN']);

export const NOM_B_SCHEMA_CONTROLLER_QUALIFICATION_ID = 'rapid-59882ea38f60-nom-b-schema-controller-qualification';
reporterHandoverAnchors.set(NOM_B_SCHEMA_CONTROLLER_QUALIFICATION_ID,
  [VARIABLE_CHARGE_PAIRED_GM_RELEASE.candidate, ELEKTRA_POST_DOLPHIN_LIVE, 'NOM_B_SCHEMA']);

export const NOM_B_SCHEMA_RECOVERY_QUALIFICATION_ID = 'rapid-59882ea38f60-nom-b-schema-recovery-qualification';
reporterHandoverAnchors.set(NOM_B_SCHEMA_RECOVERY_QUALIFICATION_ID,
  [VARIABLE_CHARGE_PAIRED_GM_RELEASE.candidate, ELEKTRA_POST_DOLPHIN_LIVE, 'NOM_B_SCHEMA_RECOVERY']);

export const OUTLOOK_STARTUP_BASE_SOURCE = Object.freeze({
  sha: outlookStartupRelease.previousSha,
  sourceDigest: '7248e4150715327c1c1f95daccd5282adab1189392bebe123b1597ac2d767715',
  lockDigest: 'f74798f4d7b49a29d92341fe41346c5caaedbe4cf116e6218ab8d97f93e7ce23',
});
export const OUTLOOK_STARTUP_LIVE = Object.freeze({
  ...ELEKTRA_POST_DOLPHIN_LIVE,
  sha: OUTLOOK_STARTUP_BASE_SOURCE.sha,
  deploymentId: 'dpl_4xXdrg9CyFUenqDYGzrJPdDHbmuS',
});
reporterHandoverAnchors.set('rapid-47f50b5dcf25-nom-b-schema-recovery-qualification',
  [OUTLOOK_STARTUP_BASE_SOURCE, OUTLOOK_STARTUP_LIVE, 'NOM_B_AFTER_DASHBOARD_SCHEMA_RECOVERY']);
export const OUTLOOK_STARTUP_RELEASE_QUALIFICATION_ID = 'rapid-47f50b5dcf25-outlook-startup-release-qualification';
reporterHandoverAnchors.set(OUTLOOK_STARTUP_RELEASE_QUALIFICATION_ID,
  [OUTLOOK_STARTUP_BASE_SOURCE, OUTLOOK_STARTUP_LIVE, 'OUTLOOK_STARTUP_RELEASE']);

export const KEN_NOM_B_WEEKLY_QUALIFICATION_ID = 'rapid-e910e06374c4-nom-b-weekly-ken-ito-qualification';
export const KEN_NOM_B_WEEKLY_LIVE = Object.freeze({
  ...OUTLOOK_STARTUP_LIVE,
  sha: outlookStartupRelease.candidate.sha,
  deploymentId: 'dpl_8syu1NsRqYngzk41Zccn3DtwxsfX',
});
reporterHandoverAnchors.set(KEN_NOM_B_WEEKLY_QUALIFICATION_ID,
  [outlookStartupRelease.candidate, KEN_NOM_B_WEEKLY_LIVE, 'KEN_NOM_B_WEEKLY']);

export const PENDING_TRADER_QUALIFICATION_ID = 'rapid-927fc90ac98d-pending-trader-read-guard-qualification';
export const PENDING_TRADER_LIVE_SOURCE = Object.freeze({
  sha: '927fc90ac98de7df25735d221336a4a113715c61',
  sourceDigest: 'df63f09a5147e10ce1dc6476f2910e3bd0c434a120cb349f7f28d52794028af7',
  lockDigest: outlookStartupRelease.candidate.lockDigest,
});
export const PENDING_TRADER_LIVE = Object.freeze({
  ...KEN_NOM_B_WEEKLY_LIVE,
  sha: PENDING_TRADER_LIVE_SOURCE.sha,
  deploymentId: 'dpl_7Rzny3NcAtkrcSH7ZyQu5AYGPDAi',
  configurationDigest: 'bce2a62b010120ab49fa597b83c77665a9107a27033b9e1a2c5e42c4c3fb5c56',
});
reporterHandoverAnchors.set(PENDING_TRADER_QUALIFICATION_ID,
  [PENDING_TRADER_LIVE_SOURCE, PENDING_TRADER_LIVE, 'PENDING_TRADER']);

export const PENDING_TRADER_PREREQUISITES = Object.freeze({
  adapter: 'pending-trader-migration',
  adapterDigest: '9b756c0032035702343b30f6a7e9fe25e2ae5370512b2856c00e9c72bb16f469',
  plan: {
    migrations: [{
      path: 'supabase/migrations/20261221170000_pending_fcuno_trader.sql',
      digest: '6e14019750e93bbdfaed7d2792e4ee6cb0c6025ded84b1826129a3dcda1eaab7',
      transactionEnvelope: true,
    }],
  },
});
export const PENDING_TRADER_RELEASE = Object.freeze({
  releaseId: 'rapid-bdfa3d053388-pending-trader',
  candidate: {
    sha: 'bdfa3d053388bba5ddc9f11db32d8350966990ba',
    sourceDigest: '594d961fda24c9e70fbf7e9ac4a6c872fd25b128757564b79ccd84d9006adac1',
    lockDigest: PENDING_TRADER_LIVE_SOURCE.lockDigest,
  },
  previous: PENDING_TRADER_LIVE,
  paths: [
    'api/_deploymentReadOnlyFetch.js', 'api/_fcunoIdentityFederation.js', 'api/_missingNomBWeekly.js', 'api/_pendingTraderAccess.js',
    'api/functions/[name].js', 'e2e/fixtures/people-access.jsx', 'e2e/people-access.spec.js',
    'src/pages/AdminControl.jsx', PENDING_TRADER_PREREQUISITES.plan.migrations[0].path,
    'tests/fcunoIdentityFederation.test.js', 'tests/missingNomBWeekly.test.js', 'tests/pendingTraderMigration.test.js', 'tests/stagedRuntimeSafety.test.js',
  ],
});

export const NOM_B_POST_PENDING_TRADER_QUALIFICATION_ID = 'rapid-bdfa3d053388-nom-b-sandbox-controller-qualification';
export const NOM_B_CURRENT_PILOT_QUALIFICATION_ID = 'rapid-bdfa3d053388-nom-b-current-pilot-controller-qualification';
export const NOM_B_SALESFORCE_PRODUCTION_QUALIFICATION_ID = 'rapid-bdfa3d053388-nom-b-salesforce-production-controller-qualification';
export const NOM_B_DISABLED_FILING_QUALIFICATION_ID = 'rapid-bdfa3d053388-nom-b-disabled-filing-controller-qualification';
export const NOM_B_FILING_SOURCE_ADMISSION_QUALIFICATION_ID = 'rapid-bdfa3d053388-nom-b-filing-source-admission-controller-qualification';
export const NOM_B_FILING_LINEAGE_QUALIFICATION_ID = 'rapid-bdfa3d053388-nom-b-filing-lineage-controller-qualification';
export const NOM_B_DEVEE_ROLLBACK_OWNER_QUALIFICATION_ID = 'rapid-bdfa3d053388-nom-b-devee-rollback-owner-qualification';
const nomBCurrentBaselineQualifications = [
  NOM_B_POST_PENDING_TRADER_QUALIFICATION_ID, NOM_B_CURRENT_PILOT_QUALIFICATION_ID, NOM_B_SALESFORCE_PRODUCTION_QUALIFICATION_ID,
  NOM_B_DISABLED_FILING_QUALIFICATION_ID, NOM_B_FILING_SOURCE_ADMISSION_QUALIFICATION_ID, NOM_B_FILING_LINEAGE_QUALIFICATION_ID,
  NOM_B_DEVEE_ROLLBACK_OWNER_QUALIFICATION_ID,
];
export const DASHBOARD_SELECTED_YEAR_CONTROLLER_QUALIFICATION_ID = 'rapid-bdfa3d053388-dashboard-selected-year-controller-qualification';
export const DASHBOARD_SELECTED_YEAR_LINEAGE_QUALIFICATION_ID = 'rapid-bdfa3d053388-dashboard-selected-year-lineage-controller-qualification';
const currentPendingTraderBaselineQualifications = [
  ...nomBCurrentBaselineQualifications, DASHBOARD_SELECTED_YEAR_CONTROLLER_QUALIFICATION_ID,
  DASHBOARD_SELECTED_YEAR_LINEAGE_QUALIFICATION_ID,
];
export const NOM_B_DEVEE_ROLLBACK_AFTER_DASHBOARD_QUALIFICATION_ID = 'rapid-8ea9afa2c2f7-nom-b-devee-rollback-owner-qualification';
export const NOM_B_DEVEE_INSTALL_READBACK_RECOVERY_ID = 'rapid-8ea9afa2c2f7-nom-b-devee-install-readback-recovery';
export const NOM_B_DEVEE_INSTALL_STAGE_RECOVERY_ID = 'rapid-8ea9afa2c2f7-nom-b-devee-install-stage-recovery';
export const NOM_B_DEVEE_HISTORICAL_CLEANUP_ID = 'rapid-8ea9afa2c2f7-nom-b-devee-historical-fixture-cleanup';
export const NOM_B_DEVEE_QUICK_REMOVAL_CLOSURE_ID = 'rapid-8ea9afa2c2f7-nom-b-devee-quick-removal-closure';
export const NOM_B_DEVEE_PR542_REHEARSAL_ID = 'rapid-8ea9afa2c2f7-nom-b-pr542-gm-controller-baseline';
export const NOM_B_DEVEE_PR542_GM_LIVE_ID = 'rapid-ca5386a4a9d8-nom-b-pr542-gm-live-baseline';
export const NOM_B_DEVEE_FILING_DIAGNOSTICS_QUALIFICATION_ID = 'rapid-ca5386a4a9d8-nom-b-devee-filing-diagnostics';
export const NOM_B_DEVEE_POST_HK_QUALIFICATION_ID = 'rapid-d560fd92788e-nom-b-devee-filing-diagnostics';
export const NOM_B_DEVEE_WORKER_409_QUALIFICATION_ID = 'rapid-d560fd92788e-nom-b-devee-worker-409';
export const NOM_B_DISABLED_FILING_STAGE_ADMISSION_QUALIFICATION_ID = 'rapid-d560fd92788e-nom-b-disabled-filing-stage-admission';
export const NOM_B_OAUTH_REGISTRATION_QUALIFICATION_ID = 'rapid-d560fd92788e-nom-b-oauth-registration';
export const DISABLED_REVIEW_QUALIFICATION_ID = 'rapid-f8c2d64b9f8b-disabled-outlook-qualification';
export const GM_DIRECT_CHARGES_QUALIFICATION_ID = 'rapid-a8491e1e4ffc-gm-direct-charges-qualification';
export const ALIGNED_NOM_B_PILOT_QUALIFICATION_ID = 'rapid-163e32fb499a-nom-b-pilot-stage-qualification';
export const NOM_B_PILOT_CSP_QUALIFICATION_ID = 'rapid-163e32fb499a-nom-b-pilot-csp-stage-qualification';
export const NOM_B_RETAINED_OUTLOOK_DIAGNOSTICS_QUALIFICATION_ID = 'rapid-163e32fb499a-nom-b-retained-outlook-diagnostics';
export const NOM_B_PILOT_FIXTURE_QUALIFICATION_ID = 'rapid-163e32fb499a-nom-b-protected-fixture-qualification';
export const NOM_B_PILOT_ADOPTION_QUALIFICATION_ID = 'rapid-163e32fb499a-nom-b-protected-devee-adoption';
export const NOM_B_PROTECTED_REHEARSAL_QUALIFICATION_ID = 'rapid-163e32fb499a-nom-b-protected-rehearsal';
export const NOM_B_STORE_OIDC_RECOVERY_QUALIFICATION_ID = 'rapid-163e32fb499a-nom-b-oidc-recovery';
export const NOM_B_REVISION_DEVEE_QUALIFICATION_ID = 'rapid-163e32fb499a-nom-b-revision-devee-qualification';
export const NOM_B_REVISION_DEVEE_RETRY_QUALIFICATION_ID = 'rapid-163e32fb499a-nom-b-revision-devee-retry-qualification';
export const NOM_B_REVISION_DEVEE_PDF_QUALIFICATION_ID = 'rapid-163e32fb499a-nom-b-revision-devee-pdf-qualification';
export const NOM_B_PRIVATE_SANDBOX_QUALIFICATION_ID = 'rapid-163e32fb499a-nom-b-private-sandbox-qualification';
export const NOM_B_PRIVATE_OWNED_MIRROR_QUALIFICATION_ID = 'rapid-163e32fb499a-nom-b-private-owned-mirror-qualification';
export const NOM_B_PRODUCTION_READINESS_QUALIFICATION_ID = 'rapid-163e32fb499a-nom-b-production-readiness-qualification';
export const NOM_B_PRIVATE_PRODUCTION_QUALIFICATION_ID = 'rapid-163e32fb499a-nom-b-private-production-controller';
export const NOM_B_EXPIRED_IDENTITY_RECOVERY_QUALIFICATION_ID = 'rapid-163e32fb499a-nom-b-expired-identity-recovery';
export const NOM_B_PRIVATE_ROLLBACK_SANDBOX_QUALIFICATION_ID = 'rapid-163e32fb499a-nom-b-private-rollback-sandbox';
export const NOM_B_ROLLBACK_MIRROR_RECOVERY_QUALIFICATION_ID = 'rapid-163e32fb499a-nom-b-rollback-mirror-recovery';
export const NOM_B_ROLLBACK_PRODUCTION_QUALIFICATION_ID = 'rapid-163e32fb499a-nom-b-rollback-production';
export const NOM_B_ROLLBACK_PRODUCTION_RECOVERY_QUALIFICATION_ID = 'rapid-163e32fb499a-nom-b-rollback-production-runtime-recovery';
export const BUYER_RECEIVABLE_INTAKE_QUALIFICATION_ID = 'rapid-163e32fb499a-buyer-receivable-private-intake';
export const BUYER_RECEIVABLE_MIRROR_RECOVERY_QUALIFICATION_ID = 'rapid-163e32fb499a-buyer-receivable-mirror-recovery';
export const ISSUED_RECEIVABLE_FCOS_QUALIFICATION_ID = 'rapid-163e32fb499a-issued-buyer-receivables-qualification';
export const NOM_B_REVISION_STAGE_QUALIFICATION_ID = 'rapid-163e32fb499a-nom-b-revision-stage-recovery-qualification';
export const NOM_B_REVISION_DEVEE_URI_QUALIFICATION_ID = 'rapid-163e32fb499a-nom-b-revision-devee-uri-qualification';
export const HK_AGENT_CHARGES_QUALIFICATION_ID = 'rapid-f8c2d64b9f8b-hk-agent-charges-qualification';
export const NOM_B_ROUTE_PAIR_ID = 'rapid-f8c2d64b9f8b-nom-b-route-pair';
export const NOM_B_RESTRICTED_PAIR_ID = 'rapid-f8c2d64b9f8b-nom-b-restricted-pair';
export const NOM_B_SPLIT_PAIR_ID = 'rapid-f8c2d64b9f8b-nom-b-split-pair';
export const NOM_B_HOSTED_PAIR_ID = 'rapid-f8c2d64b9f8b-nom-b-hosted-pair';
export const NOM_B_BRIDGE_RECOVERY_QUALIFICATION_ID = 'rapid-f8c2d64b9f8b-nom-b-bridge-devee-recovery';
export const REVIEW_QUALIFICATION_ID = 'rapid-8e4eabef4c20-exception-review-qualification';
export const RENEWAL_QUALIFICATION_ID = 'rapid-96754bc57725-renewal-qualification';
export const CONTRACT_REGISTER_QUALIFICATION_ID = 'rapid-ff7fc24903f5-contract-register-qualification';
export const JOURNAL_DIAGNOSTIC_QUALIFICATION_ID = 'rapid-ff7fc24903f5-salesforce-journal-diagnostic';
export const BUYER_ASSIGNMENT_QUALIFICATION_ID = 'rapid-3fe4ba1ff2ec-buyer-sales-support-assignment';
export const INVOICE_TRIGGER_RECOVERY_QUALIFICATION_ID = 'rapid-3fe4ba1ff2ec-invoice-trigger-devee-recovery-admission-v2';
export const POST_INVOICE_GM_REASON_QUALIFICATION_ID = 'rapid-3fe4ba1ff2ec-post-invoice-gm-reason-qualification';
export const NOM_B_OAUTH_PORT_CLEARANCE_QUALIFICATION_ID = 'rapid-3fe4ba1ff2ec-nom-b-oauth-registration';
export const PORT_CLEARANCE_CURRENCY_QUALIFICATION_ID = 'rapid-d560fd92788e-port-clearance-fx-qualification';
export const HK_ITEMIZED_VARIABLE_CHARGES_QUALIFICATION_ID = 'rapid-ca5386a4a9d8-hk-itemized-variable-charges-qualification';
export const VARIABLE_CHARGE_GM_EDITOR_CONTROLLER_QUALIFICATION_ID = 'rapid-8ea9afa2c2f7-variable-charge-gm-editor-qualification';
export const isCurrentPendingTraderBaselineQualification = releaseId => currentPendingTraderBaselineQualifications.includes(releaseId)
  || releaseId === NOM_B_DEVEE_ROLLBACK_AFTER_DASHBOARD_QUALIFICATION_ID
  || releaseId === NOM_B_DEVEE_INSTALL_READBACK_RECOVERY_ID
  || releaseId === NOM_B_DEVEE_INSTALL_STAGE_RECOVERY_ID
  || releaseId === NOM_B_DEVEE_HISTORICAL_CLEANUP_ID
  || releaseId === NOM_B_DEVEE_QUICK_REMOVAL_CLOSURE_ID
  || releaseId === NOM_B_DEVEE_PR542_REHEARSAL_ID
  || releaseId === NOM_B_DEVEE_PR542_GM_LIVE_ID
  || releaseId === NOM_B_DEVEE_FILING_DIAGNOSTICS_QUALIFICATION_ID
  || releaseId === NOM_B_DEVEE_POST_HK_QUALIFICATION_ID
  || releaseId === NOM_B_DEVEE_WORKER_409_QUALIFICATION_ID
  || releaseId === NOM_B_DISABLED_FILING_STAGE_ADMISSION_QUALIFICATION_ID
  || releaseId === NOM_B_OAUTH_REGISTRATION_QUALIFICATION_ID
  || releaseId === DISABLED_REVIEW_QUALIFICATION_ID
  || releaseId === GM_DIRECT_CHARGES_QUALIFICATION_ID
  || releaseId === ALIGNED_NOM_B_PILOT_QUALIFICATION_ID
  || releaseId === NOM_B_PILOT_CSP_QUALIFICATION_ID
  || releaseId === NOM_B_RETAINED_OUTLOOK_DIAGNOSTICS_QUALIFICATION_ID
  || releaseId === NOM_B_PILOT_FIXTURE_QUALIFICATION_ID
  || releaseId === NOM_B_PILOT_ADOPTION_QUALIFICATION_ID
  || releaseId === NOM_B_PROTECTED_REHEARSAL_QUALIFICATION_ID
  || releaseId === NOM_B_STORE_OIDC_RECOVERY_QUALIFICATION_ID
  || releaseId === NOM_B_REVISION_DEVEE_QUALIFICATION_ID
  || releaseId === NOM_B_REVISION_DEVEE_RETRY_QUALIFICATION_ID
  || releaseId === NOM_B_REVISION_DEVEE_PDF_QUALIFICATION_ID
  || releaseId === NOM_B_PRIVATE_SANDBOX_QUALIFICATION_ID
  || releaseId === NOM_B_PRIVATE_OWNED_MIRROR_QUALIFICATION_ID
  || releaseId === NOM_B_PRODUCTION_READINESS_QUALIFICATION_ID
  || releaseId === NOM_B_PRIVATE_PRODUCTION_QUALIFICATION_ID
  || releaseId === NOM_B_EXPIRED_IDENTITY_RECOVERY_QUALIFICATION_ID
  || releaseId === NOM_B_PRIVATE_ROLLBACK_SANDBOX_QUALIFICATION_ID
  || releaseId === NOM_B_ROLLBACK_MIRROR_RECOVERY_QUALIFICATION_ID
  || releaseId === NOM_B_ROLLBACK_PRODUCTION_QUALIFICATION_ID
  || releaseId === ISSUED_RECEIVABLE_FCOS_QUALIFICATION_ID
  || releaseId === BUYER_RECEIVABLE_MIRROR_RECOVERY_QUALIFICATION_ID
  || releaseId === BUYER_RECEIVABLE_INTAKE_QUALIFICATION_ID
  || releaseId === NOM_B_ROLLBACK_PRODUCTION_RECOVERY_QUALIFICATION_ID
  || releaseId === NOM_B_REVISION_STAGE_QUALIFICATION_ID
  || releaseId === nomBForwardQualificationId
  || isNomBForwardControllerQualification(releaseId)
  || isNomBForwardDeveeClosureQualification(releaseId)
  || releaseId === NOM_B_REVISION_DEVEE_URI_QUALIFICATION_ID
  || releaseId === HK_AGENT_CHARGES_QUALIFICATION_ID
  || releaseId === NOM_B_ROUTE_PAIR_ID
  || releaseId === NOM_B_RESTRICTED_PAIR_ID
  || releaseId === NOM_B_SPLIT_PAIR_ID
  || releaseId === NOM_B_HOSTED_PAIR_ID
  || releaseId === NOM_B_BRIDGE_RECOVERY_QUALIFICATION_ID
  || releaseId === REVIEW_QUALIFICATION_ID
  || releaseId === RENEWAL_QUALIFICATION_ID
  || releaseId === CONTRACT_REGISTER_QUALIFICATION_ID
  || releaseId === JOURNAL_DIAGNOSTIC_QUALIFICATION_ID
  || releaseId === BUYER_ASSIGNMENT_QUALIFICATION_ID
  || releaseId === INVOICE_TRIGGER_RECOVERY_QUALIFICATION_ID
  || releaseId === NOM_B_OAUTH_PORT_CLEARANCE_QUALIFICATION_ID
  || releaseId === POST_INVOICE_GM_REASON_QUALIFICATION_ID
  || releaseId === VARIABLE_CHARGE_GM_EDITOR_CONTROLLER_QUALIFICATION_ID
  || releaseId === PORT_CLEARANCE_CURRENCY_QUALIFICATION_ID
  || releaseId === HK_ITEMIZED_VARIABLE_CHARGES_QUALIFICATION_ID;
export const NOM_B_POST_PENDING_TRADER_LIVE = Object.freeze({
  ...PENDING_TRADER_LIVE,
  sha: PENDING_TRADER_RELEASE.candidate.sha,
  deploymentId: 'dpl_93HWiFQYk2ShcTTRUoRKinoc4Dhv',
  schemaDigest: 'e22fdea7b800687069e445117ce5081bc0e4b5af7bfa17d52ee1b12f90dd7099',
  tradeFxRuntimeDigest: '62dddf7376b406f190d6949da2e1795467efd29815efd896cd41bb24743c9853',
  tradeFxReporterDigest: '1684bb98a1dbe7b4fd34895f575409da8b1b8a52bc1e21108863a0abe314e000',
});
for (const qualificationId of currentPendingTraderBaselineQualifications) {
  reporterHandoverAnchors.set(qualificationId,
    [PENDING_TRADER_RELEASE.candidate, NOM_B_POST_PENDING_TRADER_LIVE, 'NOM_B_POST_PENDING_TRADER']);
}

export const NOM_B_DEVEE_ROLLBACK_DASHBOARD_SOURCE = Object.freeze({
  sha: dashboardSelectedYearCandidate,
  sourceDigest: 'dc63919acc05b136a902c1528308a9c99f8f4ed77326352cb5fde7dccfe3b3b9',
  lockDigest: '8d212b18bd5f5016717c8cc844a7bed0665b43e41690e7bfc9710c8d54560ea5',
});
export const NOM_B_DEVEE_ROLLBACK_DASHBOARD_LIVE = Object.freeze({
  ...NOM_B_POST_PENDING_TRADER_LIVE,
  sha: NOM_B_DEVEE_ROLLBACK_DASHBOARD_SOURCE.sha,
  deploymentId: 'dpl_Ap7fN91A9jxvHRvkD9urbRER9sN9',
});
reporterHandoverAnchors.set(NOM_B_DEVEE_ROLLBACK_AFTER_DASHBOARD_QUALIFICATION_ID,
  [NOM_B_DEVEE_ROLLBACK_DASHBOARD_SOURCE, NOM_B_DEVEE_ROLLBACK_DASHBOARD_LIVE, 'NOM_B_DEVEE_ROLLBACK_AFTER_DASHBOARD']);
reporterHandoverAnchors.set(NOM_B_DEVEE_INSTALL_READBACK_RECOVERY_ID,
  [NOM_B_DEVEE_ROLLBACK_DASHBOARD_SOURCE, NOM_B_DEVEE_ROLLBACK_DASHBOARD_LIVE, 'NOM_B_DEVEE_INSTALL_READBACK_RECOVERY']);
reporterHandoverAnchors.set(NOM_B_DEVEE_INSTALL_STAGE_RECOVERY_ID,
  [NOM_B_DEVEE_ROLLBACK_DASHBOARD_SOURCE, NOM_B_DEVEE_ROLLBACK_DASHBOARD_LIVE, 'NOM_B_DEVEE_INSTALL_STAGE_RECOVERY']);
reporterHandoverAnchors.set(NOM_B_DEVEE_HISTORICAL_CLEANUP_ID,
  [NOM_B_DEVEE_ROLLBACK_DASHBOARD_SOURCE, NOM_B_DEVEE_ROLLBACK_DASHBOARD_LIVE, 'NOM_B_DEVEE_HISTORICAL_CLEANUP']);
reporterHandoverAnchors.set(NOM_B_DEVEE_QUICK_REMOVAL_CLOSURE_ID,
  [NOM_B_DEVEE_ROLLBACK_DASHBOARD_SOURCE, NOM_B_DEVEE_ROLLBACK_DASHBOARD_LIVE, 'NOM_B_DEVEE_QUICK_REMOVAL_CLOSURE']);
reporterHandoverAnchors.set(NOM_B_DEVEE_PR542_REHEARSAL_ID,
  [NOM_B_DEVEE_ROLLBACK_DASHBOARD_SOURCE, NOM_B_DEVEE_ROLLBACK_DASHBOARD_LIVE, 'NOM_B_DEVEE_PR542_REHEARSAL']);
export const NOM_B_DEVEE_PR542_GM_SOURCE = Object.freeze({
  sha: pr542DeveeRehearsalGmBaseline.sha,
  sourceDigest: 'c84c849f9c990ceb8f6f6354bd522f2b4f54c45b891104b4d94dddacf629a227',
  lockDigest: NOM_B_DEVEE_ROLLBACK_DASHBOARD_SOURCE.lockDigest,
});
export const NOM_B_DEVEE_PR542_GM_LIVE = Object.freeze({
  ...NOM_B_DEVEE_ROLLBACK_DASHBOARD_LIVE,
  ...pr542DeveeRehearsalGmBaseline,
});
export const NOM_B_DEVEE_POST_HK_SOURCE = Object.freeze({
  sha: pr542DeveeRehearsalLive.sha,
  sourceDigest: '48aa7d1c4661851f40f6fcd4641e3f39dbafe303ce9dee78a594a30815f24429',
  lockDigest: NOM_B_DEVEE_PR542_GM_SOURCE.lockDigest,
});
export const NOM_B_DEVEE_POST_HK_LIVE = Object.freeze({
  ...NOM_B_DEVEE_PR542_GM_LIVE,
  ...pr542DeveeRehearsalLive,
});
reporterHandoverAnchors.set(NOM_B_DEVEE_POST_HK_QUALIFICATION_ID,
  [NOM_B_DEVEE_POST_HK_SOURCE, NOM_B_DEVEE_POST_HK_LIVE, 'NOM_B_DEVEE_POST_HK']);

reporterHandoverAnchors.set(NOM_B_DEVEE_WORKER_409_QUALIFICATION_ID,
  [NOM_B_DEVEE_POST_HK_SOURCE, NOM_B_DEVEE_POST_HK_LIVE, 'NOM_B_DEVEE_WORKER_409']);
reporterHandoverAnchors.set(NOM_B_DISABLED_FILING_STAGE_ADMISSION_QUALIFICATION_ID,
  [NOM_B_DEVEE_POST_HK_SOURCE, NOM_B_DEVEE_POST_HK_LIVE, 'NOM_B_DISABLED_FILING_STAGE_ADMISSION']);
reporterHandoverAnchors.set(NOM_B_OAUTH_REGISTRATION_QUALIFICATION_ID,
  [NOM_B_DEVEE_POST_HK_SOURCE, NOM_B_DEVEE_POST_HK_LIVE, 'NOM_B_OAUTH_REGISTRATION']);
export const NOM_B_OAUTH_PORT_CLEARANCE_LIVE = Object.freeze({
  ...NOM_B_DEVEE_POST_HK_LIVE,
  sha: nomBOAuthPortClearanceSource.sha,
  deploymentId: nomBOAuthPortClearanceDeployment,
});
reporterHandoverAnchors.set(NOM_B_OAUTH_PORT_CLEARANCE_QUALIFICATION_ID,
  [nomBOAuthPortClearanceSource, NOM_B_OAUTH_PORT_CLEARANCE_LIVE, 'NOM_B_OAUTH_PORT_CLEARANCE']);
reporterHandoverAnchors.set(POST_INVOICE_GM_REASON_QUALIFICATION_ID,
  [nomBOAuthPortClearanceSource, NOM_B_OAUTH_PORT_CLEARANCE_LIVE, 'POST_INVOICE_GM_REASON']);
reporterHandoverAnchors.set(BUYER_ASSIGNMENT_QUALIFICATION_ID,
  [nomBOAuthPortClearanceSource, NOM_B_OAUTH_PORT_CLEARANCE_LIVE, 'BUYER_INVOICE_SALES_SUPPORT']);
reporterHandoverAnchors.set(INVOICE_TRIGGER_RECOVERY_QUALIFICATION_ID,
  [nomBOAuthPortClearanceSource, NOM_B_OAUTH_PORT_CLEARANCE_LIVE, 'INVOICE_TRIGGER_DEVEE_RECOVERY']);


reporterHandoverAnchors.set(NOM_B_DEVEE_PR542_GM_LIVE_ID,
  [NOM_B_DEVEE_PR542_GM_SOURCE, NOM_B_DEVEE_PR542_GM_LIVE, 'NOM_B_DEVEE_PR542_GM_LIVE']);

reporterHandoverAnchors.set(NOM_B_DEVEE_FILING_DIAGNOSTICS_QUALIFICATION_ID,
  [NOM_B_DEVEE_PR542_GM_SOURCE, NOM_B_DEVEE_PR542_GM_LIVE, 'NOM_B_DEVEE_FILING_DIAGNOSTICS']);

reporterHandoverAnchors.set(PORT_CLEARANCE_CURRENCY_QUALIFICATION_ID,
  [NOM_B_DEVEE_POST_HK_SOURCE, NOM_B_DEVEE_POST_HK_LIVE, 'PORT_CLEARANCE_CURRENCY']);

reporterHandoverAnchors.set(HK_ITEMIZED_VARIABLE_CHARGES_QUALIFICATION_ID,
  [NOM_B_DEVEE_PR542_GM_SOURCE, NOM_B_DEVEE_PR542_GM_LIVE, 'HK_ITEMIZED_VARIABLE_CHARGES']);

reporterHandoverAnchors.set(VARIABLE_CHARGE_GM_EDITOR_CONTROLLER_QUALIFICATION_ID,
  [NOM_B_DEVEE_ROLLBACK_DASHBOARD_SOURCE, NOM_B_DEVEE_ROLLBACK_DASHBOARD_LIVE, 'VARIABLE_CHARGE_GM_EDITOR']);

export function isPendingTraderContinuation(manifest) {
  return Boolean(manifest && matchesReporterContinuation(manifest, PENDING_TRADER_RELEASE));
}

export const DECEMBER_DASHBOARD_CONTROLLER_QUALIFICATION_ID = 'rapid-59882ea38f60-dashboard-december-controller-qualification';
reporterHandoverAnchors.set(DECEMBER_DASHBOARD_CONTROLLER_QUALIFICATION_ID,
  [VARIABLE_CHARGE_PAIRED_GM_RELEASE.candidate, ELEKTRA_POST_DOLPHIN_LIVE, 'DECEMBER_DASHBOARD']);
export const DECEMBER_DASHBOARD_LINEAGE_QUALIFICATION_ID = 'rapid-59882ea38f60-dashboard-december-lineage-qualification';
reporterHandoverAnchors.set(DECEMBER_DASHBOARD_LINEAGE_QUALIFICATION_ID,
  [VARIABLE_CHARGE_PAIRED_GM_RELEASE.candidate, ELEKTRA_POST_DOLPHIN_LIVE, 'DECEMBER_DASHBOARD_LINEAGE']);
export const DECEMBER_DASHBOARD_PILOT_QUALIFICATION_ID = 'rapid-59882ea38f60-dashboard-december-terms-continuity-qualification';
reporterHandoverAnchors.set(DECEMBER_DASHBOARD_PILOT_QUALIFICATION_ID,
  [VARIABLE_CHARGE_PAIRED_GM_RELEASE.candidate, ELEKTRA_POST_DOLPHIN_LIVE, 'DECEMBER_DASHBOARD_TERMS_CONTINUITY']);

export function isVariableChargePairedGmContinuation(manifest) {
  return Boolean(manifest && matchesReporterContinuation(manifest, VARIABLE_CHARGE_PAIRED_GM_RELEASE));
}

export const POST_INVOICE_GM_REASON_PREREQUISITES = Object.freeze({
  adapter: 'post-invoice-gm-reason-migration',
  adapterDigest: '271d30751fbe79d717f9535e4288e8748d57eede1b9beeb03e172bb3db20c00e',
  plan: {
    migrations: [{
      path: 'supabase/migrations/20261224031850_post_invoice_gm_reason_optional.sql',
      digest: 'bc4af0f6302fd735ee7a9eb7534d8bb3aadcc14081b538fff42591debcb7b936',
    }],
  },
});

export const POST_INVOICE_GM_REASON_RELEASE = Object.freeze({
  releaseId: 'rapid-ff7fc24903f5-post-invoice-gm-reason',
  candidate: {
    sha: 'ff7fc24903f50d0a530fc524215a30b8e2bc07d0',
    sourceDigest: 'c2d2277640365ae2fe7c59c7e989ee4f4474cd7722bfbdd151112bc7f5855414',
    lockDigest: nomBOAuthPortClearanceSource.lockDigest,
  },
  previous: NOM_B_OAUTH_PORT_CLEARANCE_LIVE,
  paths: [
    'api/_variableCharges.js',
    'e2e/fixtures/variable-charge-review.jsx',
    'e2e/variable-charge-review.spec.js',
    'src/components/payments/VariableCharges.jsx',
    'supabase/migrations/20261224031850_post_invoice_gm_reason_optional.sql',
    'tests/postInvoiceResolutionDatabase.test.js',
  ],
});

// The diagnostic handover must leave the verified NEW GLOBAL deployment unchanged.
export const POST_GM_LIVE = Object.freeze({
  ...NOM_B_OAUTH_PORT_CLEARANCE_LIVE,
  sha: POST_INVOICE_GM_REASON_RELEASE.candidate.sha,
  deploymentId: 'dpl_Dgu1TmRh8nuAR9GCUsRdnqW21Zz8',
  schemaDigest: '05628329f3c378cc0d821b2efd47147b06fbe88610dadb3a50b152ac4b4b959b',
});
reporterHandoverAnchors.set(JOURNAL_DIAGNOSTIC_QUALIFICATION_ID,
  [POST_INVOICE_GM_REASON_RELEASE.candidate, POST_GM_LIVE, 'SALESFORCE_JOURNAL_DIAGNOSTIC']);

export function isPostInvoiceGmReasonContinuation(manifest) {
  return Boolean(manifest && matchesReporterContinuation(manifest, POST_INVOICE_GM_REASON_RELEASE));
}

reporterHandoverAnchors.set(CONTRACT_REGISTER_QUALIFICATION_ID,
  [POST_INVOICE_GM_REASON_RELEASE.candidate, POST_GM_LIVE, 'CONTRACT_REGISTER']);
export const CONTRACT_REGISTER_PREREQUISITES = Object.freeze({
  adapter: 'contract-renewal-migration',
  adapterDigest: '2b0245d60652c27af12bfd2fda4f298cd85956f6b04b0652b40c68c5571fc2e4',
  plan: { migrations: [{ path: 'supabase/migrations/20261226000100_terms_claim_renewal.sql', digest: 'bf0b7fdd28fd79597d4e101e5c280dae809183d131a39f1ce27c4f6afe758709' }] },
});
export const CONTRACT_REGISTER_RELEASE = Object.freeze({
  releaseId: 'rapid-96754bc57725-contract-register',
  candidate: {
    sha: '96754bc577253fb521959497972e1a66065fe301',
    sourceDigest: '7efba943093f5e9f26676982f686a0b3e60ca1299c98ff53357647b6b7c612c6',
    lockDigest: POST_INVOICE_GM_REASON_RELEASE.candidate.lockDigest,
  },
  previous: POST_GM_LIVE,
  paths: ['api/_contractRegister.js', 'api/_termsManagement.js', 'scripts/archive-terms-private.mjs',
    'src/components/terms/ContractRegister.jsx', 'src/pages/TermsManagement.jsx',
    'supabase/migrations/20261226000100_terms_claim_renewal.sql', 'tests/contractRegister.test.js'],
});
export function isContractRegister(manifest) {
  return Boolean(manifest && matchesReporterContinuation(manifest, CONTRACT_REGISTER_RELEASE));
}

export const REGISTER_LIVE = Object.freeze({
  ...POST_GM_LIVE, sha: CONTRACT_REGISTER_RELEASE.candidate.sha,
  deploymentId: 'dpl_2axqBXt3MVVEmnTB7WskPSn4rMmD',
  schemaDigest: '1fd065992203bd76acb542f9700ab67964cded105512a852de0c6df593062e47',
});
reporterHandoverAnchors.set(RENEWAL_QUALIFICATION_ID,
  [CONTRACT_REGISTER_RELEASE.candidate, REGISTER_LIVE, 'RENEWAL_SCHEDULER']);
export const RENEWAL_RELEASE = Object.freeze({
  releaseId: 'rapid-8e4eabef4c20-renewal-scheduler',
  candidate: {
    sha: '8e4eabef4c20a478eb05ce24ee745c16b748cd4b',
    sourceDigest: 'f20c86180abfbd4bedc10d9f222a14b5e5cf022c27a4a6979342ba60aa174555',
    lockDigest: CONTRACT_REGISTER_RELEASE.candidate.lockDigest,
  },
  previous: REGISTER_LIVE,
  paths: ['api/_marketCronIngress.js', 'tests/marketCronIngress.test.js'],
});
export function isRenewalScheduler(manifest) {
  return Boolean(manifest && matchesReporterContinuation(manifest, RENEWAL_RELEASE));
}
export const RENEWAL_LIVE = Object.freeze({
  ...REGISTER_LIVE, sha: RENEWAL_RELEASE.candidate.sha,
  deploymentId: 'dpl_GQECFkexumuMi64TypJRyxiiMcg1',
});
reporterHandoverAnchors.set(REVIEW_QUALIFICATION_ID,
  [RENEWAL_RELEASE.candidate, RENEWAL_LIVE, 'EXCEPTION_REVIEW']);
export const REVIEW_RELEASE = Object.freeze({
  releaseId: 'rapid-f8c2d64b9f8b-exception-review',
  candidate: {
    sha: 'f8c2d64b9f8b33631c5ee7507083d06bbd323aee',
    sourceDigest: '8b88f695688a26467d87891053e11db33ff12ca702089bae8482b8f94b504456',
    lockDigest: RENEWAL_RELEASE.candidate.lockDigest,
  },
  previous: RENEWAL_LIVE,
  paths: [
    'api/_dashboardReviewQueries.js',
    'api/functions/[name].js',
    'src/content/page-methodologies.json',
    'src/lib/exceptionReviewClassifier.js',
    'src/lib/exceptionReviewWorkflow.js',
    'src/lib/pageMethodologies.js',
    'src/pages/ReviewQueue.jsx',
    'tests/exceptionReviewPaging.test.js'
],
});
export function isExceptionReviewRelease(manifest) {
  return Boolean(manifest && matchesReporterContinuation(manifest, REVIEW_RELEASE));
}

export const EXCEPTION_REVIEW_LIVE = Object.freeze({
  ...RENEWAL_LIVE, sha: REVIEW_RELEASE.candidate.sha,
  deploymentId: 'dpl_EWNkTPHMSQxd2sHZWPrg5KA2JYk6',
});
export const HK_AGENT_CHARGES_LIVE = Object.freeze({
  ...EXCEPTION_REVIEW_LIVE, sha: hkAgentCharges.candidate.sha,
  deploymentId: 'dpl_65CHW24Wuoj6x2SYezFpLAhHc36M',
});
reporterHandoverAnchors.set(GM_DIRECT_CHARGES_QUALIFICATION_ID,
  [hkAgentCharges.candidate, HK_AGENT_CHARGES_LIVE, 'GM_DIRECT_CHARGES']);
export const ALIGNED_NOM_B_PILOT_LIVE = Object.freeze({
  ...HK_AGENT_CHARGES_LIVE, sha: alignedNomBPilotStage.previousSha,
  deploymentId: alignedNomBPilotStage.previousDeploymentId,
});
// The reviewed Production catalog added four dormant NOM B credentials and two Blob entries.
export const NOM_B_REVISION_STAGE_LIVE = Object.freeze({
  ...ALIGNED_NOM_B_PILOT_LIVE,
  configurationDigest: '2b4f8c9c1a2ad739a54798c7ae8fba0d3f31a7d53a5c401019df66c9cd461b34',
});
reporterHandoverAnchors.set(NOM_B_PRIVATE_SANDBOX_QUALIFICATION_ID,
  [gmDirectCharges.candidate, NOM_B_REVISION_STAGE_LIVE, 'NOM_B_PRIVATE_SANDBOX']);
reporterHandoverAnchors.set(NOM_B_PRIVATE_OWNED_MIRROR_QUALIFICATION_ID,
  [gmDirectCharges.candidate, NOM_B_REVISION_STAGE_LIVE, 'NOM_B_PRIVATE_OWNED_MIRROR']);
reporterHandoverAnchors.set(NOM_B_PRODUCTION_READINESS_QUALIFICATION_ID,
  [gmDirectCharges.candidate, NOM_B_REVISION_STAGE_LIVE, 'NOM_B_PRODUCTION_READINESS']);
reporterHandoverAnchors.set(NOM_B_PRIVATE_PRODUCTION_QUALIFICATION_ID,
  [gmDirectCharges.candidate, NOM_B_REVISION_STAGE_LIVE, 'NOM_B_PRIVATE_PRODUCTION']);
reporterHandoverAnchors.set(NOM_B_EXPIRED_IDENTITY_RECOVERY_QUALIFICATION_ID,
  [gmDirectCharges.candidate, NOM_B_REVISION_STAGE_LIVE, 'NOM_B_EXPIRED_IDENTITY_RECOVERY']);
reporterHandoverAnchors.set(NOM_B_PRIVATE_ROLLBACK_SANDBOX_QUALIFICATION_ID,
  [gmDirectCharges.candidate, NOM_B_REVISION_STAGE_LIVE, 'NOM_B_PRIVATE_ROLLBACK_SANDBOX']);
reporterHandoverAnchors.set(NOM_B_ROLLBACK_MIRROR_RECOVERY_QUALIFICATION_ID,
  [gmDirectCharges.candidate, NOM_B_REVISION_STAGE_LIVE, 'NOM_B_ROLLBACK_MIRROR_RECOVERY']);
reporterHandoverAnchors.set(NOM_B_ROLLBACK_PRODUCTION_QUALIFICATION_ID,
  [gmDirectCharges.candidate, NOM_B_REVISION_STAGE_LIVE, 'NOM_B_ROLLBACK_PRODUCTION']);
reporterHandoverAnchors.set(ISSUED_RECEIVABLE_FCOS_QUALIFICATION_ID,
  [gmDirectCharges.candidate, NOM_B_REVISION_STAGE_LIVE, 'ISSUED_RECEIVABLE_FCOS']);
reporterHandoverAnchors.set(BUYER_RECEIVABLE_MIRROR_RECOVERY_QUALIFICATION_ID,
  [gmDirectCharges.candidate, NOM_B_REVISION_STAGE_LIVE, 'BUYER_RECEIVABLE_MIRROR_RECOVERY']);
reporterHandoverAnchors.set(BUYER_RECEIVABLE_INTAKE_QUALIFICATION_ID,
  [gmDirectCharges.candidate, NOM_B_REVISION_STAGE_LIVE, 'BUYER_RECEIVABLE_INTAKE']);
reporterHandoverAnchors.set(NOM_B_ROLLBACK_PRODUCTION_RECOVERY_QUALIFICATION_ID,
  [gmDirectCharges.candidate, NOM_B_REVISION_STAGE_LIVE, 'NOM_B_ROLLBACK_PRODUCTION_RUNTIME_RECOVERY']);
reporterHandoverAnchors.set(nomBForwardQualificationId,
  [DISPUTE_HANDOFF_RELEASE.candidate, nomBForwardLive, 'NOM_B_FORWARD_STAGE']);
reporterHandoverAnchors.set(NOM_B_REVISION_STAGE_QUALIFICATION_ID,
  [gmDirectCharges.candidate, NOM_B_REVISION_STAGE_LIVE, 'NOM_B_REVISION_STAGE']);
reporterHandoverAnchors.set(ALIGNED_NOM_B_PILOT_QUALIFICATION_ID,
  [gmDirectCharges.candidate, ALIGNED_NOM_B_PILOT_LIVE, 'ALIGNED_NOM_B_PILOT']);
reporterHandoverAnchors.set(NOM_B_PILOT_CSP_QUALIFICATION_ID,
  [gmDirectCharges.candidate, ALIGNED_NOM_B_PILOT_LIVE, 'NOM_B_PILOT_CSP']);
reporterHandoverAnchors.set(NOM_B_RETAINED_OUTLOOK_DIAGNOSTICS_QUALIFICATION_ID,
  [gmDirectCharges.candidate, ALIGNED_NOM_B_PILOT_LIVE, 'NOM_B_RETAINED_OUTLOOK_DIAGNOSTICS']);
reporterHandoverAnchors.set(NOM_B_PILOT_FIXTURE_QUALIFICATION_ID,
  [gmDirectCharges.candidate, ALIGNED_NOM_B_PILOT_LIVE, 'NOM_B_PILOT_FIXTURE']);
reporterHandoverAnchors.set(NOM_B_PILOT_ADOPTION_QUALIFICATION_ID,
  [gmDirectCharges.candidate, ALIGNED_NOM_B_PILOT_LIVE, 'NOM_B_PILOT_ADOPTION']);
reporterHandoverAnchors.set(NOM_B_PROTECTED_REHEARSAL_QUALIFICATION_ID,
  [gmDirectCharges.candidate, ALIGNED_NOM_B_PILOT_LIVE, 'NOM_B_PROTECTED_REHEARSAL']);
reporterHandoverAnchors.set(NOM_B_STORE_OIDC_RECOVERY_QUALIFICATION_ID,
  [gmDirectCharges.candidate, ALIGNED_NOM_B_PILOT_LIVE, 'NOM_B_STORE_OIDC_RECOVERY']);
reporterHandoverAnchors.set(NOM_B_REVISION_DEVEE_QUALIFICATION_ID,
  [gmDirectCharges.candidate, ALIGNED_NOM_B_PILOT_LIVE, 'NOM_B_REVISION_DEVEE']);
reporterHandoverAnchors.set(NOM_B_REVISION_DEVEE_RETRY_QUALIFICATION_ID,
  [gmDirectCharges.candidate, ALIGNED_NOM_B_PILOT_LIVE, 'NOM_B_REVISION_DEVEE_RETRY']);
reporterHandoverAnchors.set(NOM_B_REVISION_DEVEE_PDF_QUALIFICATION_ID,
  [gmDirectCharges.candidate, ALIGNED_NOM_B_PILOT_LIVE, 'NOM_B_REVISION_DEVEE_PDF']);
reporterHandoverAnchors.set(NOM_B_REVISION_DEVEE_URI_QUALIFICATION_ID,
  [gmDirectCharges.candidate, ALIGNED_NOM_B_PILOT_LIVE, 'NOM_B_REVISION_DEVEE_URI']);
reporterHandoverAnchors.set(DISABLED_REVIEW_QUALIFICATION_ID,
  [REVIEW_RELEASE.candidate, EXCEPTION_REVIEW_LIVE, 'DISABLED_OUTLOOK_AFTER_REVIEW']);
reporterHandoverAnchors.set(HK_AGENT_CHARGES_QUALIFICATION_ID,
  [REVIEW_RELEASE.candidate, EXCEPTION_REVIEW_LIVE, 'HK_AGENT_CHARGES']);
reporterHandoverAnchors.set(NOM_B_ROUTE_PAIR_ID,
  [REVIEW_RELEASE.candidate, EXCEPTION_REVIEW_LIVE, 'NOM_B_ROUTE_PAIR']);
reporterHandoverAnchors.set(NOM_B_RESTRICTED_PAIR_ID,
  [REVIEW_RELEASE.candidate, EXCEPTION_REVIEW_LIVE, 'NOM_B_RESTRICTED_PAIR']);
reporterHandoverAnchors.set(NOM_B_SPLIT_PAIR_ID,
  [REVIEW_RELEASE.candidate, EXCEPTION_REVIEW_LIVE, 'NOM_B_SPLIT_PAIR']);
reporterHandoverAnchors.set(NOM_B_HOSTED_PAIR_ID,
  [REVIEW_RELEASE.candidate, EXCEPTION_REVIEW_LIVE, 'NOM_B_HOSTED_PAIR']);
reporterHandoverAnchors.set(NOM_B_BRIDGE_RECOVERY_QUALIFICATION_ID,
  [REVIEW_RELEASE.candidate, EXCEPTION_REVIEW_LIVE, 'NOM_B_BRIDGE_DEVEE_RECOVERY']);

export function isAlignedNomBPilotStage(manifest) {
  return alignedNomBPilotStages.some(release => manifest?.candidate?.sha === release.candidate.sha
    && routineReporterScope(manifest.paths) === release.scope) && isRoutineAppReporterContinuation(manifest);
}

export function isDisabledAfterReview(manifest) {
  const candidate = manifest?.candidate?.sha;
  return [nomBDisabledAfterReview.candidate.sha, nomBPairedPilotStage.candidate.sha].includes(candidate)
    && isRoutineAppReporterContinuation(manifest) && isDisabledNomBFilingClient(manifest);
}

export function isGmDirectChargeReview(manifest) {
  return manifest?.candidate?.sha === gmDirectCharges.candidate.sha && isRoutineAppReporterContinuation(manifest)
    && routineReporterScope(manifest.paths) === gmDirectCharges.scope;
}

export function isHkAgentChargeReview(manifest) {
  return manifest?.candidate?.sha === hkAgentCharges.candidate.sha && isRoutineAppReporterContinuation(manifest)
    && routineReporterScope(manifest.paths) === hkAgentCharges.scope;
}

export function isIssuedReceivableFollowup(manifest) {
  return manifest?.candidate?.sha === issuedReceivableRelease.candidate.sha
    && isRoutineAppReporterContinuation(manifest) && routineReporterScope(manifest.paths) === issuedReceivableRelease.scope;
}

export function isDisputeHandoffContinuation(manifest) {
  return Boolean(manifest && matchesReporterContinuation(manifest, DISPUTE_HANDOFF_RELEASE));
}

export function usesContractRegister(manifest) {
  return isDisputeHandoffContinuation(manifest) || isDisputeHandoffQualification(manifest?.releaseId)
    || isIssuedReceivableFollowup(manifest) || isContractRegister(manifest) || isRenewalScheduler(manifest) || isExceptionReviewRelease(manifest)
    || isAlignedNomBPilotStage(manifest) || isDisabledAfterReview(manifest) || isHkAgentChargeReview(manifest) || isGmDirectChargeReview(manifest);
}

const outlookNativeHandoffBaselines = new Map([
  ['a778db43dc2ea60677f052e9844d6e51d8308c90', OUTLOOK_NATIVE_HANDOFF_LIVE],
  ['68f709ee89bb002eb5e75bc378c07d1bfb057dac', OUTLOOK_AFTER_BIMCO_LIVE],
]);

for (const id of [DISPUTE_HANDOFF_ORIGINAL_QUALIFICATION_ID, DISPUTE_HANDOFF_RUNTIME_QUALIFICATION_ID, DISPUTE_HANDOFF_TERMS_QUALIFICATION_ID, DISPUTE_HANDOFF_CONTROLLER_QUALIFICATION_ID]) {
  reporterHandoverAnchors.set(id, [issuedReceivableRelease.candidate, DISPUTE_HANDOFF_RELEASE.previous, 'DISPUTE_HANDOFF']);
}

const appReporterReleases = [DISPUTE_HANDOFF_RELEASE, REVIEW_RELEASE, RENEWAL_RELEASE, CONTRACT_REGISTER_RELEASE, POST_INVOICE_GM_REASON_RELEASE, PENDING_TRADER_RELEASE, VARIABLE_CHARGE_PAIRED_GM_RELEASE, AI_MODEL_CATALOG_RELEASE, EMAIL_ROUTER_DESTINATION_RELEASE, TERMS_PILOT_RELEASE, MONTHLY_OFFICE_REPORTER_RELEASE, DOLPHIN_REPORTER_RELEASE, DASHBOARD_REPORTER_RELEASE, NOM_B_WEEKLY_REPORTER_RELEASE, CIA_REPORTER_RELEASE, RELEASE_LIST_REPORTER_RELEASE, AUTOMATION_REPORTER_RELEASE, BACKLOG_APP_REPORTER_RELEASE, WEEKLY_OUTCOME_RELEASE, DASHBOARD_CLEAR_RELEASE, WEEKLY_COVERAGE_RELEASE, BUYER_SCOPE_RELEASE, WEEKLY_CUTOFF_RELEASE, DIRECT_FILING_RELEASE, FIXED_EXTRA_COST_RELEASE, REVIEWED_ROSTER_RELEASE];

export function appReporterReleaseForCandidate(sha) {
  return appReporterReleases.find(pin => pin.candidate.sha === sha);
}

export const STEM_FIXED_STAFF_PAYMENT_BASELINE = Object.freeze({
  candidateSha: '958a485315cc24d7f056462eac659ebb4825e06e',
  sha: 'e377f61efdbf83a911d43748cb7ccea0d6762fd4',
  deploymentId: 'dpl_GxBm3Ab3eTwHGFnLkDPHVTKWdrwk',
  releaseId: 'rapid-958a485315cc-stem-fixed-unit',
  manifestHash: 'e3bd709b80af2e4463b69268c609078e98f86aceeffea2ea20c9ce7720a440d4',
});
export const stemFixedUnitSuccessorId = STEM_FIXED_STAFF_PAYMENT_BASELINE.releaseId + '-checkpoint-recovery';
export const stemFixedPaymentLayoutReleaseId = 'rapid-958a485315cc-stem-fixed-payment-layout-preservation';
export const STEM_FIXED_PAYMENT_LAYOUT_SOURCE = Object.freeze({
  sourceCommit: STEM_FIXED_STAFF_PAYMENT_BASELINE.candidateSha,
  sourceTreeHash: '689d922f7c21b9f60cf9551f897b2158b65172723a691b4ba27ad2f00c883e82',
  fingerprint: 'df791c4f4c141c1718abe921f46db6f035a0e123724ec9d15df4035ab71a6533',
  mirrorReceiptId: 8398624458,
});
const stemFixedPaths = [
  'force-app/main/default/lwc/fcbStemExtraCosts/fcbStemExtraCosts.html',
  'force-app/main/default/lwc/fcbStemExtraCosts/fcbStemExtraCosts.js',
  'tests/stemExtraChargeFixedUnit.test.js',
];
export const staffPaymentReleaseSuffix = '-fx-staff-payment';
const staffPaymentPaths = [
  'api/_tradeCashValuationReportService.js',
  'api/_tradeFxReportingSalesforce.js',
  'force-app/main/default/classes/FcosStaffPaymentReportRest.cls',
  'force-app/main/default/layouts/Payment__c-Payment Layout.layout-meta.xml',
  'force-app/main/default/triggers/PaymentTrigger.trigger',
];

const staffPaymentActivationPaths = [
  'api/internal/staff-payment-readiness.js',
  'force-app/main/default/classes/FcosStaffPaymentRateReconciliation.cls',
  'force-app/main/default/objects/Fcos_Trading_FX_Setting__c/fields/Staff_Payment_FX_Enabled__c.field-meta.xml',
];

const nativePdfSuccessor = Object.freeze({
  sha: '20e5035ca645e20eeffb08614baa32de7c004aaf',
  salesforceFingerprint: '48e3ca4e239df286ed2745775f698f44beb5e3d857fae5b1e1c0ce9353fac8fa',
  salesforceSourceTreeHash: '21a28e107a473a4ea6d0ef6e3deb01c12011127aeeea5a8d879ed2c7793ae11e',
});
const qatFixtureSuccessor = Object.freeze({
  sha: '16c0857eef558febed8b5db9b8b6dfb121e30cb2',
  salesforceFingerprint: '82c1f8002d39c35a9af353b0e79318bfbd17ea91d772e38c7d65a5574f1195d8',
  salesforceSourceTreeHash: '9f9bae5b0a61da268f2f5cd8b5d111873a5877c2b67ae4858823be1dca73028f',
});
const candidateShas = Object.freeze({
  [TRADE_FX_RUNTIME_PROFILE]: Object.freeze(['8fc6311930ecab74dd700fe11055a808901cdf7c']),
  [TRADE_FX_SIGNED_RUNTIME_PROFILE]: Object.freeze([
    '4648286713f1b5fa1631dfe8c53ba73766737372',
    nativePdfSuccessor.sha,
    qatFixtureSuccessor.sha,
  ]),
});
const adapter = 'salesforce-reviewed-manifest';
const runtimeEnvironment = Object.freeze({
  FCOS_ENABLE_TRADE_CASH_COMPLETION_READ: 'true',
  FCOS_ENABLE_TRADE_FX_RANGES: 'true',
});
const runtimeProfiles = Object.freeze({
  [TRADE_FX_RUNTIME_PROFILE]:runtimeEnvironment,
  [TRADE_FX_SIGNED_RUNTIME_PROFILE]:Object.freeze({ ...runtimeEnvironment, FCOS_ENABLE_TRADE_FX_RUNTIME_PROOF:'true' }),
});

export function usesTradeFxSignedRuntime(manifest) {
  return manifest.runtimeProfile === TRADE_FX_SIGNED_RUNTIME_PROFILE;
}

export function usesTradeFxRuntimeContinuation(manifest) {
  return manifest.runtimeProfile === TRADE_FX_CONTINUATION_RUNTIME_PROFILE;
}

export function usesTradeFxDedicatedReporter(manifest) {
  return manifest.runtimeProfile === TRADE_FX_DEDICATED_REPORTER_PROFILE;
}

export function usesStaffPaymentReporterSuccessor(manifest) {
  return usesTradeFxDedicatedReporter(manifest) && Boolean(manifest.prerequisites?.plan?.staffPaymentOption1);
}

export function activatesStaffPaymentReporter(manifest) {
  return usesStaffPaymentReporterSuccessor(manifest) && Boolean(manifest.prerequisites.plan.staffPaymentOption1.activation);
}

export function retainsStaffPaymentReporter(manifest) {
  return usesTradeFxDedicatedReporter(manifest) && manifest.prerequisites?.plan?.staffPaymentCarryForward === true;
}

export const monthlyOfficeWorkbookRecoveryReleaseId = MONTHLY_OFFICE_REPORTER_RELEASE.releaseId + '-workbook-recovery';
export const dashboardObservationRecoveryReleaseId = DASHBOARD_REPORTER_RELEASE.releaseId + '-observation-recovery';

function matchesReporterReleaseId(pin, releaseId) {
  return pin.releaseId === releaseId
    || pin === VARIABLE_CHARGE_PAIRED_GM_RELEASE && releaseId === variableChargePairedGmOriginalReleaseId
    || pin === MONTHLY_OFFICE_REPORTER_RELEASE && releaseId === monthlyOfficeWorkbookRecoveryReleaseId
    || pin === DASHBOARD_REPORTER_RELEASE && releaseId === dashboardObservationRecoveryReleaseId;
}

function matchesReporterContinuation(manifest, pin) {
  return usesTradeFxDedicatedReporter(manifest) && matchesReporterReleaseId(pin, manifest.releaseId)
    && Object.entries(pin.candidate).every(([key, value]) => manifest.candidate?.[key] === value)
    && Object.entries(pin.previous).every(([key, value]) => manifest.previous?.[key] === value);
}

export function isMonthlyOfficeReporterContinuation(manifest) {
  return matchesReporterContinuation(manifest, MONTHLY_OFFICE_REPORTER_RELEASE);
}

export function isDashboardReporterContinuation(manifest) {
  return matchesReporterContinuation(manifest, DASHBOARD_REPORTER_RELEASE);
}

export function isNomBWeeklyReporterContinuation(manifest) {
  return matchesReporterContinuation(manifest, NOM_B_WEEKLY_REPORTER_RELEASE);
}

export function isCiaReporterContinuation(manifest) {
  return matchesReporterContinuation(manifest, CIA_REPORTER_RELEASE);
}

export function isBacklogAppReporterContinuation(manifest) {
  return matchesReporterContinuation(manifest, BACKLOG_APP_REPORTER_RELEASE);
}

export function isWeeklyOutcomeContinuation(manifest) {
  return matchesReporterContinuation(manifest, WEEKLY_OUTCOME_RELEASE);
}

export function isDashboardClearContinuation(manifest) {
  return matchesReporterContinuation(manifest, DASHBOARD_CLEAR_RELEASE);
}

export function isReviewedRosterContinuation(manifest) {
  return matchesReporterContinuation(manifest, REVIEWED_ROSTER_RELEASE);
}

export function isFixedExtraCostContinuation(manifest) {
  return matchesReporterContinuation(manifest, FIXED_EXTRA_COST_RELEASE);
}

export function isDirectFilingContinuation(manifest) {
  return matchesReporterContinuation(manifest, DIRECT_FILING_RELEASE);
}

export function isWeeklyCutoffContinuation(manifest) {
  return matchesReporterContinuation(manifest, WEEKLY_CUTOFF_RELEASE);
}

export function isBuyerScopeContinuation(manifest) {
  return matchesReporterContinuation(manifest, BUYER_SCOPE_RELEASE);
}

export function isWeeklyCoverageContinuation(manifest) {
  return matchesReporterContinuation(manifest, WEEKLY_COVERAGE_RELEASE);
}

export function requiresWeeklyOutcomeSmoke(manifest) {
  return isWeeklyOutcomeContinuation(manifest) || isDashboardClearContinuation(manifest) || isWeeklyCoverageContinuation(manifest) || isBuyerScopeContinuation(manifest)
    || isWeeklyCutoffContinuation(manifest)
    || isDirectFilingContinuation(manifest)
    || isReviewedRosterContinuation(manifest);
}

export function requiresReleaseListSmoke(manifest, afterPrerequisites) {
  return requiresWeeklyOutcomeSmoke(manifest) || isBacklogAppReporterContinuation(manifest)
    || isFixedExtraCostContinuation(manifest) || requiresDashboardExpectedProfitSmoke(manifest)
    || (afterPrerequisites && isReleaseListReporterContinuation(manifest));
}

export function isReleaseListAutomation(manifest) {
  return matchesReporterContinuation(manifest, AUTOMATION_REPORTER_RELEASE);
}

export function isReleaseListReporterContinuation(manifest) {
  return matchesReporterContinuation(manifest, RELEASE_LIST_REPORTER_RELEASE) || isReleaseListAutomation(manifest);
}

export function isReleaseListControllerQualification(manifest) {
  if ([KEN_NOM_B_WEEKLY_QUALIFICATION_ID, PENDING_TRADER_QUALIFICATION_ID].includes(manifest?.releaseId)
    || isCurrentPendingTraderBaselineQualification(manifest?.releaseId)) return true;
  if ([EMAIL_ROUTER_DESTINATION_QUALIFICATION_ID, AI_MODEL_CATALOG_QUALIFICATION_ID,
    AI_MODEL_CATALOG_REAUTH_QUALIFICATION_ID, BUYER_INVOICE_OVERDUE_QUALIFICATION_ID, OUTLOOK_DEVEE_PILOT_QUALIFICATION_ID,
    OUTLOOK_NATIVE_HANDOFF_QUALIFICATION_ID, OUTLOOK_AFTER_BIMCO_QUALIFICATION_ID, OUTLOOK_STARTUP_RELEASE_QUALIFICATION_ID,
    ELEKTRA_BDN_CONTROLLER_QUALIFICATION_ID, OUTLOOK_DEVEE_BASELINE_QUALIFICATION_ID,
    VARIABLE_CHARGE_PAIRED_GM_HANDOVER_QUALIFICATION_ID, VARIABLE_CHARGE_PAIRED_GM_AUDIT_QUALIFICATION_ID,
    VARIABLE_CHARGE_PAIRED_GM_SCHEMA_ORDER_QUALIFICATION_ID, ELEKTRA_POST_DOLPHIN_QUALIFICATION_ID,
    NOM_B_SCHEMA_CONTROLLER_QUALIFICATION_ID, DECEMBER_DASHBOARD_CONTROLLER_QUALIFICATION_ID,
    DECEMBER_DASHBOARD_LINEAGE_QUALIFICATION_ID, DECEMBER_DASHBOARD_PILOT_QUALIFICATION_ID].includes(manifest?.releaseId)) return true;
  return isDisputeHandoffQualification(manifest?.releaseId)
    || manifest?.releaseId === ISSUED_RECEIVABLE_FCOS_QUALIFICATION_ID
    || manifest?.releaseId === BUYER_RECEIVABLE_MIRROR_RECOVERY_QUALIFICATION_ID
    || manifest?.releaseId === BUYER_RECEIVABLE_INTAKE_QUALIFICATION_ID
    || manifest?.releaseId === RELEASE_LIST_CONTROLLER_QUALIFICATION_ID
    || manifest?.releaseId === ROUTINE_SPEED_QUALIFICATION_ID
    || manifest?.releaseId === ORDINARY_REPORTER_QUALIFICATION_ID
    || manifest?.releaseId === AUTOMATION_QUALIFICATION_ID
    || manifest?.releaseId === REVIEWED_ROSTER_QUALIFICATION_ID
    || manifest?.releaseId === ROUTINE_APP_HANDOVER_QUALIFICATION_ID
    || manifest?.releaseId === FIXED_EXTRA_COST_QUALIFICATION_ID
    || manifest?.releaseId === DIRECT_FILING_QUALIFICATION_ID
    || manifest?.releaseId === WEEKLY_CUTOFF_QUALIFICATION_ID
    || manifest?.releaseId === BUYER_SCOPE_QUALIFICATION_ID
    || manifest?.releaseId === WEEKLY_COVERAGE_QUALIFICATION_ID
    || manifest?.releaseId === DASHBOARD_CLEAR_QUALIFICATION_ID
    || manifest?.releaseId === WEEKLY_OUTCOME_QUALIFICATION_ID
    || manifest?.releaseId === BACKLOG_APP_QUALIFICATION_ID
    || manifest?.releaseId === ROUTINE_CLEANUP_QUALIFICATION_ID
    || manifest?.releaseId === INVOICE_ACCEPTANCE_QUALIFICATION_ID;
}

export function requiresMonthlyOfficeWorkbookSmoke(manifest) {
  return usesContractRegister(manifest) || isPostInvoiceGmReasonContinuation(manifest) || isPendingTraderContinuation(manifest) || isVariableChargePairedGmContinuation(manifest) || isAiModelCatalogContinuation(manifest) || isEmailRouterDestinationContinuation(manifest) || isTermsPilot(manifest) || isMonthlyOfficeReporterContinuation(manifest) || isDashboardReporterContinuation(manifest)
    || isNomBWeeklyReporterContinuation(manifest) || isCiaReporterContinuation(manifest)
    || isReleaseListReporterContinuation(manifest) || isOrdinaryAppReporterContinuation(manifest)
    || isRoutineAppReporterContinuation(manifest) || isNomBWeeklyActivationContinuation(manifest)
    || isBacklogAppReporterContinuation(manifest) || isFixedExtraCostContinuation(manifest) || requiresWeeklyOutcomeSmoke(manifest);
}

export function requiresDedicatedReporterPrerequisiteReadback(manifest) {
  return isReleaseListReporterContinuation(manifest) || isTermsPilot(manifest)
    || isEmailRouterDestinationContinuation(manifest) || isAiModelCatalogContinuation(manifest)
    || isVariableChargePairedGmContinuation(manifest) || isPendingTraderContinuation(manifest)
    || isDisputeHandoffContinuation(manifest) || isContractRegister(manifest) || isPostInvoiceGmReasonContinuation(manifest);
}

export function dedicatedReporterSchemaDigest(manifest, phase, manifestHash, prerequisite) {
  const baseline = manifest.previous.schemaDigest;
  const releaseList = requiresDedicatedReporterPrerequisiteReadback(manifest);
  if ((!releaseList && !isNomBWeeklyReporterContinuation(manifest)) || phase === 'stage') return baseline;
  if (prerequisite === undefined && (releaseList ? phase === 'pre-prerequisites' : phase === 'promote')) return baseline;
  const { database } = prerequisite?.result ?? {};
  enforce(prerequisite?.outcome === 'applied' && prerequisite.operationId === `${manifest.releaseId}-prerequisites`
    && prerequisite.result.manifestHash === manifestHash && prerequisite.result.passed === true
    && prerequisite.result.backwardCompatible === true && database?.readbackVerified === true
    && database.destructiveRollback === false && /^[a-f0-9]{64}$/u.test(database.schemaDigest || '')
    && (isEmailRouterDestinationContinuation(manifest)
      ? database.schemaDigest === baseline && baseline === EMAIL_ROUTER_DESTINATION_RELEASE.previous.schemaDigest
      : isTermsPilot(manifest)
      ? database.schemaDigest === baseline && baseline === TERMS_PILOT_RELEASE.previous.schemaDigest
      : database.schemaDigest !== baseline), releaseList ? 'RELEASE_LIST_REPORTER_SCHEMA_READBACK_REQUIRED'
      : 'NOM_B_WEEKLY_REPORTER_SCHEMA_READBACK_REQUIRED');
  return database.schemaDigest;
}

export function inheritsStemFixedReporter(manifest) {
  return isOrdinaryAppReporterContinuation(manifest) || isRoutineAppReporterContinuation(manifest) || isNomBWeeklyActivationContinuation(manifest)
    || appReporterReleases.some(pin => matchesReporterContinuation(manifest, pin));
}

export function requiresStaffPaymentStageBinding(manifest) {
  return isStaffPaymentStageRecovery(manifest) || retainsStaffPaymentReporter(manifest) || inheritsStemFixedReporter(manifest);
}

function reporterDigest(manifest) {
  return createHash('sha256').update(JSON.stringify({ profile: TRADE_FX_DEDICATED_REPORTER_PROFILE,
    enabled: true, actorHash: manifest.reportingActorHash, configDigest: manifest.reporterConfigDigest })).digest('hex');
}

function runtimeIdentity(manifest) {
  validateTradeFxRuntimeProfile(manifest.runtimeProfile, manifest);
  // Continuation carries the exact previously signed runtime configuration.
  const profile = (usesTradeFxRuntimeContinuation(manifest) || usesTradeFxDedicatedReporter(manifest)) ? TRADE_FX_SIGNED_RUNTIME_PROFILE : manifest.runtimeProfile;
  const environment = runtimeProfiles[profile];
  const runtimeDigest = createHash('sha256').update(JSON.stringify({ profile, environment })).digest('hex');
  return { environment, runtimeDigest };
}

function enforce(proof, code) {
  if (!proof) throw Object.assign(new Error(code), { code });
}

function exactStemFixedPaymentLayoutPlan(plan) {
  const source = STEM_FIXED_PAYMENT_LAYOUT_SOURCE;
  const expectedKeys = ['backwardCompatible', 'salesforceFingerprint', 'salesforceSourceTreeHash', 'staffPaymentCarryForward',
    'stemFixedMirrorReceiptId', 'stemFixedPaymentLayoutClosureId'];
  return Object.keys(plan).sort().join(',') === expectedKeys.join(',')
    && plan.salesforceSourceTreeHash === source.sourceTreeHash && plan.salesforceFingerprint === source.fingerprint
    && plan.stemFixedMirrorReceiptId === source.mirrorReceiptId
    && Number.isSafeInteger(plan.stemFixedPaymentLayoutClosureId) && plan.stemFixedPaymentLayoutClosureId > 0;
}

export function validateTradeFxRuntimeProfile(profile, { candidate, previous, selection, moduleInventory, prerequisites, reportingActorHash, reporterConfigDigest, reviewedRateCases, staffAccessDigest, releaseId, paths, controllerSha }) {
  enforce((profile === TRADE_FX_SIGNED_RUNTIME_PROFILE || profile === TRADE_FX_DEDICATED_REPORTER_PROFILE) ? /^[a-f0-9]{64}$/u.test(reportingActorHash) : reportingActorHash === undefined,
    'TRADE_FX_REPORTING_ACTOR_BINDING_INVALID');
  enforce(profile === TRADE_FX_SIGNED_RUNTIME_PROFILE ? /^[a-f0-9]{64}$/u.test(staffAccessDigest) : staffAccessDigest === undefined,
    'TRADE_FX_STAFF_ACCESS_BINDING_INVALID');
  if (profile === TRADE_FX_SIGNED_RUNTIME_PROFILE) validateReviewedTradeFxRateDigests(reviewedRateCases);
  else enforce(reviewedRateCases === undefined,'TRADE_FX_REVIEWED_RATE_CASES_OUT_OF_SCOPE');
  enforce(profile === TRADE_FX_DEDICATED_REPORTER_PROFILE ? /^[a-f0-9]{64}$/u.test(reporterConfigDigest) : reporterConfigDigest === undefined,
    'TRADE_FX_REPORTER_CONFIG_BINDING_INVALID');
  // The independently protected handover qualifies an unchanged application.
  // Ordinary release admission still requires the live Trading FX binding.
  const scopedForwardQualification = isNomBForwardControllerQualification(releaseId);
  if (scopedForwardQualification) {
    enforce(releaseId === nomBForwardControllerQualificationId(controllerSha),
      'NOM_B_FORWARD_QUALIFICATION_CONTROLLER_MISMATCH');
  }
  const scopedDeveeClosure = isNomBForwardDeveeClosureQualification(releaseId);
  if (scopedDeveeClosure) {
    enforce(releaseId === nomBForwardDeveeClosureQualificationId(controllerSha),
      'NOM_B_DEVEE_CLOSURE_QUALIFICATION_CONTROLLER_MISMATCH');
  }
  const qualification = reporterHandoverAnchors.get(scopedForwardQualification || scopedDeveeClosure
    ? nomBForwardQualificationId : releaseId);
  if (qualification) {
    const [liveSource, liveDeployment, name] = qualification;
    if ([KEN_NOM_B_WEEKLY_QUALIFICATION_ID, PENDING_TRADER_QUALIFICATION_ID].includes(releaseId)
      || isCurrentPendingTraderBaselineQualification(releaseId)) {
      const moduleError = releaseId === KEN_NOM_B_WEEKLY_QUALIFICATION_ID
        ? 'KEN_NOM_B_QUALIFICATION_MODULES_INVALID'
        : `${name}_QUALIFICATION_MODULES_INVALID`;
      enforce(isDeepStrictEqual(moduleInventory?.map(module => module.id), pilotModules), moduleError);
    }
    enforce(profile === undefined && prerequisites === null && Array.isArray(paths) && paths.length === 0
      && Object.entries(liveSource).every(([key, value]) => candidate?.[key] === value)
      && Object.entries(liveDeployment).every(([key, value]) => previous?.[key] === value)
      && selection?.salesforce === false && selection.database === false && selection.broad === false,
    `${name}_CONTROLLER_QUALIFICATION_SCOPE_INVALID`);
    return;
  }
  const routineScope = routineReporterScope(paths);
  if (routineScope === gmDirectCharges.scope || candidate?.sha === gmDirectCharges.candidate.sha
    || releaseId === routineReporterReleaseId(gmDirectCharges.candidate.sha)) {
    enforce(isGmDirectChargeReview({ runtimeProfile: profile, releaseId, candidate, paths })
      && Object.entries(gmDirectCharges.candidate).every(([key, value]) => candidate[key] === value)
      && Object.entries(HK_AGENT_CHARGES_LIVE).every(([key, value]) => previous?.[key] === value)
      && isDeepStrictEqual(selection?.modules, pilotModules), 'GM_DIRECT_CHARGES_SCOPE_INVALID');
  }
  if (routineScope === hkAgentCharges.scope || candidate?.sha === hkAgentCharges.candidate.sha
    || releaseId === routineReporterReleaseId(hkAgentCharges.candidate.sha)) {
    enforce(isHkAgentChargeReview({ runtimeProfile: profile, releaseId, candidate, paths })
      && Object.entries(hkAgentCharges.candidate).every(([key, value]) => candidate[key] === value)
      && Object.entries(EXCEPTION_REVIEW_LIVE).every(([key, value]) => previous?.[key] === value)
      && isDeepStrictEqual(selection?.modules, pilotModules), 'HK_AGENT_CHARGES_SCOPE_INVALID');
  }
  const aligned = findAlignedNomBPilotStage(routineScope, candidate?.sha, releaseId);
  if (aligned) {
    const baseline = aligned === nomBForwardStage ? nomBForwardLive
      : aligned === nomBRevisionStage ? NOM_B_REVISION_STAGE_LIVE : ALIGNED_NOM_B_PILOT_LIVE;
    enforce(routineScope === aligned.scope && releaseId === routineReporterReleaseId(aligned.candidate.sha)
      && Object.entries(aligned.candidate).every(([key, value]) => candidate?.[key] === value)
      && Object.entries(baseline).every(([key, value]) => previous?.[key] === value)
      && isDeepStrictEqual(selection?.modules, pilotModules), 'NOM_B_ALIGNED_PILOT_STAGE_SCOPE_INVALID');
  }
  const pilot = nomBPairedPilotStage;
  if (routineScope === pilot.scope || candidate?.sha === pilot.candidate.sha
    || releaseId === routineReporterReleaseId(pilot.candidate.sha)) {
    enforce(routineScope === pilot.scope && releaseId === routineReporterReleaseId(pilot.candidate.sha)
      && Object.entries(pilot.candidate).every(([key, value]) => candidate?.[key] === value)
      && Object.entries(EXCEPTION_REVIEW_LIVE).every(([key, value]) => previous?.[key] === value)
      && isDeepStrictEqual(selection?.modules, pilotModules), 'NOM_B_PAIRED_PILOT_STAGE_SCOPE_INVALID');
  }
  if (routineScope === outlookStartupScope || candidate?.sha === outlookStartupRelease.candidate.sha
    || releaseId === routineReporterReleaseId(outlookStartupRelease.candidate.sha)) {
    enforce(isOutlookStartupContinuation({ runtimeProfile: profile, releaseId, candidate, paths })
      && Object.entries(outlookStartupRelease.candidate).every(([key, value]) => candidate?.[key] === value)
      && Object.entries(OUTLOOK_STARTUP_LIVE).every(([key, value]) => previous?.[key] === value)
      && isDeepStrictEqual(selection?.modules, pilotModules), 'OUTLOOK_STARTUP_RELEASE_SCOPE_INVALID');
  }
  if (/^rapid-[a-f0-9]{12}-nom-b-weekly-activation-v1$/u.test(releaseId || '')) {
    const needed = ['admin','cashflow_forecast','dashboard','markets','settings','buyer_invoices'];
    enforce(isNomBWeeklyActivationContinuation({runtimeProfile:profile,releaseId,candidate})
      && /^[a-f0-9]{40}$/u.test(previous?.sha || '') && previous.sha!==candidate.sha
      && /^dpl_[A-Za-z0-9]+$/u.test(previous.deploymentId || '')
      && [previous.schemaDigest,previous.configurationDigest,candidate.lockDigest]
        .every(value=>/^[a-f0-9]{64}$/u.test(value || ''))
      && prerequisites===null && reportingActorHash===STAFF_PAYMENT_REPORTER_PREDECESSOR.reportingActorHash
      && reporterConfigDigest===STAFF_PAYMENT_REPORTER_PREDECESSOR.reporterConfigDigest
      && selection?.salesforce===false && selection.database===false && selection.broad===true && selection.normalRole===true
      && Array.isArray(selection.modules) && needed.every(id=>selection.modules.includes(id))
      && Array.isArray(paths) && paths.length===weeklyActivationPaths.length && weeklyActivationPaths.every(path=>paths.includes(path)),
    'NOM_B_WEEKLY_ACTIVATION_SCOPE_INVALID');
    return;
  }
  if ([updatesRecoveryId, outlookTermsRecoveryId, decemberDashboardRecoveryId, decemberDashboardPilotRecoveryId,
    nomBDisabledFilingRecoveryId, nomBDisabledFilingLineageRecoveryId, dashboardSelectedYearLineageRecoveryId].includes(releaseId)
    || /^rapid-[a-f0-9]{12}-routine-app-v1$/u.test(releaseId || '')) {
    const needed = ['cashflow_forecast', 'dashboard', 'markets', 'settings', 'buyer_invoices'];
    if (routineScope === issuedReceivableRelease.scope || candidate?.sha === issuedReceivableRelease.candidate.sha) {
      enforce(isIssuedReceivableFollowup({ runtimeProfile: profile, releaseId, candidate, paths })
        && Object.entries(issuedReceivableRelease.candidate).every(([key, value]) => candidate[key] === value)
        && Object.entries(NOM_B_REVISION_STAGE_LIVE).every(([key, value]) => previous?.[key] === value)
        && isDeepStrictEqual(selection?.modules, pilotModules), 'ISSUED_RECEIVABLE_FCOS_SCOPE_INVALID');
    }
    const afterReview = candidate.sha === nomBDisabledAfterReview.candidate.sha;
    const afterPortClearance = candidate.sha === nomBDisabledFilingAfterPortClearance.candidate.sha;
    if (routineScope === nomBDisabledFilingHongKong.scope || candidate.sha === nomBDisabledFilingHongKong.candidate.sha || afterPortClearance || afterReview) {
      const reviewed = afterReview ? nomBDisabledAfterReview : afterPortClearance ? nomBDisabledFilingAfterPortClearance : nomBDisabledFilingHongKong;
      const baseline = afterReview ? EXCEPTION_REVIEW_LIVE : afterPortClearance ? NOM_B_OAUTH_PORT_CLEARANCE_LIVE : NOM_B_DEVEE_POST_HK_LIVE;
      enforce(routineScope === reviewed.scope
        && Object.entries(reviewed.candidate).every(([key, value]) => candidate[key] === value)
        && Object.entries(baseline).every(([key, value]) => previous?.[key] === value)
        && selection?.modules.includes('terms_management'), 'NOM_B_DISABLED_FILING_CLIENT_SCOPE_INVALID');
    }
    if ([decemberDashboardRecoveryId, decemberDashboardPilotRecoveryId].includes(releaseId)) {
      enforce(routineScope === 'dashboard-december-reconciliation'
        && Object.entries(ELEKTRA_POST_DOLPHIN_LIVE).every(([key, value]) => previous?.[key] === value)
        && candidate?.lockDigest === VARIABLE_CHARGE_PAIRED_GM_RELEASE.candidate.lockDigest
        && (releaseId !== decemberDashboardPilotRecoveryId || selection?.modules.includes('terms_management')),
      'DECEMBER_DASHBOARD_RECOVERY_BASELINE_INVALID');
    }
    if (releaseId === outlookTermsRecoveryId) {
      enforce(routineScope === 'outlook-hosted-nom-b'
        && Object.entries(OUTLOOK_DEVEE_PILOT_LIVE).every(([key,value]) => previous?.[key] === value)
        && selection?.modules.includes('terms_management'), 'OUTLOOK_TERMS_PILOT_BASELINE_INVALID');
    }
    if (routineScope === 'nom-b-disabled-filing-client'
      || [nomBDisabledFilingRecoveryId, nomBDisabledFilingLineageRecoveryId].includes(releaseId)) {
      enforce(routineScope === 'nom-b-disabled-filing-client' && candidate.sha === nomBDisabledFilingCandidate
        && candidate.sourceDigest === '654fbd72b2ef9762fef1afbffe08792063da1b992ccaf88d9953a4ff1c822acd'
        && candidate.lockDigest === PENDING_TRADER_RELEASE.candidate.lockDigest
        && Object.entries(NOM_B_POST_PENDING_TRADER_LIVE).every(([key, value]) => previous?.[key] === value)
        && selection.modules.includes('terms_management'), 'NOM_B_DISABLED_FILING_CLIENT_SCOPE_INVALID');
    }
    if (releaseId === dashboardSelectedYearLineageRecoveryId) {
      enforce(routineScope === 'dashboard-selected-year' && candidate.sha === dashboardSelectedYearCandidate
        && candidate.sourceDigest === 'dc63919acc05b136a902c1528308a9c99f8f4ed77326352cb5fde7dccfe3b3b9'
        && candidate.lockDigest === PENDING_TRADER_RELEASE.candidate.lockDigest
        && Object.entries(NOM_B_POST_PENDING_TRADER_LIVE).every(([key, value]) => previous?.[key] === value)
        && selection.modules.includes('terms_management'), 'DASHBOARD_SELECTED_YEAR_LINEAGE_SCOPE_INVALID');
    }
    if (routineScope === 'outlook-native-handoff-fix') {
      enforce(isOutlookNativeHandoffFix({ runtimeProfile: profile, releaseId, candidate, paths })
        && Object.entries(outlookNativeHandoffBaselines.get(candidate.sha)).every(([key,value]) => previous?.[key] === value)
        && candidate?.lockDigest === outlookNativeHandoffSource.lockDigest
        && selection?.modules.includes('terms_management'), 'OUTLOOK_NATIVE_HANDOFF_BASELINE_INVALID');
    }
    if (routineScope === 'bimco-priority') {
      enforce(candidate?.sha === '5bebe643556a098143a6b8936db17748337aa5b6'
        && Object.entries(BIMCO_PRIORITY_LIVE).every(([key, value]) => previous?.[key] === value)
        && candidate.lockDigest === AI_MODEL_CATALOG_RELEASE.candidate.lockDigest
        && selection?.modules.includes('terms_management'), 'BIMCO_PRIORITY_BASELINE_INVALID');
    }
    if (routineScope === 'bimco-prefill') {
      enforce(candidate?.sha === '7541a95c7ea7d62a1bd1fd4c2eed6c5c78a8d1b3'
        && Object.entries(BIMCO_PREFILL_BASELINE).every(([key, value]) => previous?.[key] === value)
        && candidate.lockDigest === AI_MODEL_CATALOG_RELEASE.candidate.lockDigest
        && selection?.modules.includes('terms_management'), 'BIMCO_PREFILL_BASELINE_INVALID');
    }
    if (routineScope === 'port-clearance-currency-evidence') {
      enforce(candidate.sha === '3fe4ba1ff2ec5fefb94c9bd6c00811ff52a7dda9'
        && candidate.sourceDigest === 'daf5f5cc90d625e29b1c5dd319a2dd721f34802c27b661df1d85f5b9e3fa0aa2'
        && candidate.lockDigest === NOM_B_DEVEE_POST_HK_SOURCE.lockDigest
        && Object.entries(NOM_B_DEVEE_POST_HK_LIVE).every(([key, value]) => previous?.[key] === value)
        && selection.modules.includes('terms_management') && selection.modules.includes('buyer_invoices'),
      'PORT_CLEARANCE_CURRENCY_BASELINE_INVALID');
    }
    if (routineScope === 'hk-itemized-variable-charges') {
      enforce(candidate.sha === 'd560fd92788e25e1483edd7848074ece1641b6a0'
        && candidate.sourceDigest === '48aa7d1c4661851f40f6fcd4641e3f39dbafe303ce9dee78a594a30815f24429'
        && candidate.lockDigest === NOM_B_DEVEE_PR542_GM_SOURCE.lockDigest
        && Object.entries(NOM_B_DEVEE_PR542_GM_LIVE).every(([key, value]) => previous?.[key] === value)
        && selection.modules.includes('terms_management') && selection.modules.includes('buyer_invoices'),
      'HK_ITEMIZED_VARIABLE_CHARGES_BASELINE_INVALID');
    }
    if (routineScope === 'variable-charge-gm-editor') {
      enforce(candidate.sha === 'ca5386a4a9d8a1f1ca5c0ff80357fcbad2915034'
        && candidate.sourceDigest === 'c84c849f9c990ceb8f6f6354bd522f2b4f54c45b891104b4d94dddacf629a227'
        && candidate.lockDigest === NOM_B_DEVEE_ROLLBACK_DASHBOARD_SOURCE.lockDigest
        && Object.entries(NOM_B_DEVEE_ROLLBACK_DASHBOARD_LIVE).every(([key, value]) => previous?.[key] === value)
        && selection.modules.includes('terms_management') && selection.modules.includes('buyer_invoices'),
      'VARIABLE_CHARGE_GM_EDITOR_BASELINE_INVALID');
    }
    if (routineScope === 'variable-charge-bdn-delivery') {
      enforce(['terms_management', 'buyer_invoices'].every(id => selection?.modules.includes(id)),
        'VARIABLE_CHARGE_BDN_SMOKE_SCOPE_INVALID');
    }
    if (routineScope === 'nom-b-weekly-ken-ito') {
      enforce(Object.entries(KEN_NOM_B_WEEKLY_LIVE).every(([key, value]) => previous?.[key] === value)
        && candidate?.lockDigest === outlookStartupRelease.candidate.lockDigest && isDeepStrictEqual(selection?.modules, pilotModules),
      'KEN_NOM_B_WEEKLY_BASELINE_INVALID');
    }
    if (routineScope === 'buyer-invoice-overdue') {
      enforce(Object.entries(AI_MODEL_CATALOG_LIVE).every(([key, value]) => previous?.[key] === value)
        && candidate?.lockDigest === AI_MODEL_CATALOG_RELEASE.candidate.lockDigest
        && selection?.modules.includes('terms_management'), 'BUYER_INVOICE_OVERDUE_BASELINE_INVALID');
    }
    // Stage and promotion bind the schema and lock to the independently verified live reporter receipt.
    enforce(isRoutineAppReporterContinuation({ runtimeProfile: profile, releaseId, candidate })
      && /^[a-f0-9]{40}$/u.test(previous?.sha || '') && previous.sha !== candidate.sha
      && /^dpl_[A-Za-z0-9]+$/u.test(previous.deploymentId || '')
      && [previous.schemaDigest, previous.configurationDigest, candidate.lockDigest]
        .every(value => /^[a-f0-9]{64}$/u.test(value || ''))
      && prerequisites === null && reportingActorHash === STAFF_PAYMENT_REPORTER_PREDECESSOR.reportingActorHash
      && reporterConfigDigest === STAFF_PAYMENT_REPORTER_PREDECESSOR.reporterConfigDigest
      && selection?.salesforce === false && selection.database === false && selection.broad === true && selection.normalRole === true
      && Array.isArray(selection.modules) && needed.every(id => selection.modules.includes(id))
      && routineScope !== null,
    'ROUTINE_APP_REPORTER_SCOPE_INVALID');
    return;
  }
  if (/^rapid-[a-f0-9]{12}-ordinary-app$/u.test(releaseId || '')) {
    const needed = ['cashflow_forecast', 'dashboard', 'markets', 'settings', 'buyer_invoices'];
    enforce(isOrdinaryAppReporterContinuation({ runtimeProfile: profile, releaseId, candidate })
      && /^[a-f0-9]{40}$/u.test(previous?.sha || '') && previous.sha !== candidate.sha
      && /^dpl_[A-Za-z0-9]+$/u.test(previous.deploymentId || '')
      && previous.schemaDigest === ROUTINE_SPEED_LIVE.schemaDigest
      && previous.configurationDigest === ROUTINE_SPEED_LIVE.configurationDigest
      && candidate.lockDigest === RELEASE_LIST_REPORTER_RELEASE.candidate.lockDigest
      && prerequisites === null && reportingActorHash === STAFF_PAYMENT_REPORTER_PREDECESSOR.reportingActorHash
      && reporterConfigDigest === STAFF_PAYMENT_REPORTER_PREDECESSOR.reporterConfigDigest
      && selection?.salesforce === false && selection.database === false && selection.broad === true && selection.normalRole === true
      && Array.isArray(selection.modules) && needed.every(id => selection.modules.includes(id))
      && Array.isArray(paths) && paths.includes(ordinaryAppReporterPaths[0]) && new Set(paths).size === paths.length
      && paths.every(path => ordinaryAppReporterPaths.includes(path)),
    'ORDINARY_APP_REPORTER_SCOPE_INVALID');
    return;
  }
  const pin = appReporterReleaseForCandidate(candidate?.sha) || appReporterReleases.find(item => matchesReporterReleaseId(item, releaseId));
  if (pin === DISPUTE_HANDOFF_RELEASE) {
    enforce(isDisputeHandoffContinuation({ runtimeProfile: profile, releaseId, candidate, previous })
      && prerequisites?.adapter === 'dispute-handoff-migration'
      && isDeepStrictEqual(prerequisites.plan, { migrations: disputeHandoffMigrations })
      && reportingActorHash === STAFF_PAYMENT_REPORTER_PREDECESSOR.reportingActorHash
      && reporterConfigDigest === STAFF_PAYMENT_REPORTER_PREDECESSOR.reporterConfigDigest
      && selection?.salesforce === false && selection.database === true && selection.normalRole === true
      && selection.broad === true && isDeepStrictEqual(selection.modules, pilotModules)
      && isDeepStrictEqual(paths, pin.paths), 'DISPUTE_HANDOFF_REPORTER_SCOPE_INVALID');
    return;
  }
  if (pin === PENDING_TRADER_RELEASE) {
    enforce(isPendingTraderContinuation({ runtimeProfile: profile, releaseId, candidate, previous })
      && isDeepStrictEqual(prerequisites, PENDING_TRADER_PREREQUISITES)
      && reportingActorHash === STAFF_PAYMENT_REPORTER_PREDECESSOR.reportingActorHash
      && reporterConfigDigest === STAFF_PAYMENT_REPORTER_PREDECESSOR.reporterConfigDigest
      && selection?.salesforce === false && selection.database === true && selection.normalRole === true
      && selection.broad === true && isDeepStrictEqual(selection.modules, pilotModules)
      && isDeepStrictEqual(paths, pin.paths), 'PENDING_TRADER_REPORTER_SCOPE_INVALID');
    return;
  }
  if (pin === REVIEW_RELEASE) {
    enforce(isExceptionReviewRelease({ runtimeProfile: profile, releaseId, candidate, previous })
      && prerequisites === null
      && reportingActorHash === STAFF_PAYMENT_REPORTER_PREDECESSOR.reportingActorHash
      && reporterConfigDigest === STAFF_PAYMENT_REPORTER_PREDECESSOR.reporterConfigDigest
      && selection?.salesforce === false && selection.database === false && selection.normalRole === true
      && selection.broad === true && isDeepStrictEqual(selection.modules, pilotModules)
      && isDeepStrictEqual(paths, pin.paths), 'EXCEPTION_REVIEW_REPORTER_SCOPE_INVALID');
    return;
  }
  if (pin === RENEWAL_RELEASE) {
    enforce(isRenewalScheduler({ runtimeProfile: profile, releaseId, candidate, previous })
      && prerequisites === null
      && reportingActorHash === STAFF_PAYMENT_REPORTER_PREDECESSOR.reportingActorHash
      && reporterConfigDigest === STAFF_PAYMENT_REPORTER_PREDECESSOR.reporterConfigDigest
      && selection?.salesforce === false && selection.database === false && selection.normalRole === true
      && selection.broad === true && isDeepStrictEqual(selection.modules, pilotModules)
      && isDeepStrictEqual(paths, pin.paths), 'RENEWAL_SCHEDULER_REPORTER_SCOPE_INVALID');
    return;
  }
  if (pin === CONTRACT_REGISTER_RELEASE) {
    enforce(isContractRegister({ runtimeProfile: profile, releaseId, candidate, previous })
      && isDeepStrictEqual(prerequisites, CONTRACT_REGISTER_PREREQUISITES)
      && reportingActorHash === STAFF_PAYMENT_REPORTER_PREDECESSOR.reportingActorHash
      && reporterConfigDigest === STAFF_PAYMENT_REPORTER_PREDECESSOR.reporterConfigDigest
      && selection?.salesforce === false && selection.database === true && selection.normalRole === true
      && selection.broad === true && isDeepStrictEqual(selection.modules, pilotModules)
      && isDeepStrictEqual(paths, pin.paths), 'CONTRACT_REGISTER_REPORTER_SCOPE_INVALID');
    return;
  }
  if (pin === POST_INVOICE_GM_REASON_RELEASE) {
    enforce(isPostInvoiceGmReasonContinuation({ runtimeProfile: profile, releaseId, candidate, previous })
      && isDeepStrictEqual(prerequisites, POST_INVOICE_GM_REASON_PREREQUISITES)
      && reportingActorHash === STAFF_PAYMENT_REPORTER_PREDECESSOR.reportingActorHash
      && reporterConfigDigest === STAFF_PAYMENT_REPORTER_PREDECESSOR.reporterConfigDigest
      && selection?.salesforce === false && selection.database === true && selection.normalRole === true
      && selection.broad === true && isDeepStrictEqual(selection.modules, pilotModules)
      && isDeepStrictEqual(paths, pin.paths), 'POST_INVOICE_GM_REASON_REPORTER_SCOPE_INVALID');
    return;
  }
  if (pin === VARIABLE_CHARGE_PAIRED_GM_RELEASE) {
    enforce(isVariableChargePairedGmContinuation({ runtimeProfile: profile, releaseId, candidate, previous })
      && isDeepStrictEqual(prerequisites, VARIABLE_CHARGE_PAIRED_GM_PREREQUISITES)
      && reportingActorHash === STAFF_PAYMENT_REPORTER_PREDECESSOR.reportingActorHash
      && reporterConfigDigest === STAFF_PAYMENT_REPORTER_PREDECESSOR.reporterConfigDigest
      && selection?.salesforce === false && selection.database === true && selection.normalRole === true
      && selection.broad === true && isDeepStrictEqual(selection.modules, pilotModules)
      && isDeepStrictEqual(paths, pin.paths), 'VARIABLE_CHARGE_PAIRED_GM_REPORTER_SCOPE_INVALID');
    return;
  }
  if (pin === AI_MODEL_CATALOG_RELEASE) {
    enforce(isAiModelCatalogContinuation({ runtimeProfile: profile, releaseId, candidate, previous })
      && isDeepStrictEqual(prerequisites, AI_MODEL_CATALOG_PREREQUISITES)
      && reportingActorHash === STAFF_PAYMENT_REPORTER_PREDECESSOR.reportingActorHash
      && reporterConfigDigest === STAFF_PAYMENT_REPORTER_PREDECESSOR.reporterConfigDigest
      && selection?.salesforce === false && selection.database === true && selection.normalRole === true
      && selection.broad === true && isDeepStrictEqual(selection.modules, pilotModules)
      && isDeepStrictEqual(paths, pin.paths), 'AI_MODEL_CATALOG_REPORTER_SCOPE_INVALID');
    return;
  }
  if (pin === EMAIL_ROUTER_DESTINATION_RELEASE) {
    enforce(isEmailRouterDestinationContinuation({ runtimeProfile: profile, releaseId, candidate, previous })
      && isDeepStrictEqual(prerequisites, EMAIL_ROUTER_DESTINATION_PREREQUISITES)
      && reportingActorHash === STAFF_PAYMENT_REPORTER_PREDECESSOR.reportingActorHash
      && reporterConfigDigest === STAFF_PAYMENT_REPORTER_PREDECESSOR.reporterConfigDigest
      && selection?.salesforce === false && selection.database === true && selection.normalRole === true
      && selection.broad === true && isDeepStrictEqual(selection.modules, pilotModules)
      && isDeepStrictEqual(paths, pin.paths), 'EMAIL_ROUTER_DESTINATION_REPORTER_SCOPE_INVALID');
    return;
  }
  if (pin === TERMS_PILOT_RELEASE) {
    enforce(isTermsPilot({ runtimeProfile: profile, releaseId, candidate, previous })
      && isDeepStrictEqual(prerequisites, pilotPrerequisites)
      && reportingActorHash === STAFF_PAYMENT_REPORTER_PREDECESSOR.reportingActorHash
      && reporterConfigDigest === STAFF_PAYMENT_REPORTER_PREDECESSOR.reporterConfigDigest
      && selection?.salesforce === false && selection.database === true && selection.normalRole === true
      && selection.broad === true && isDeepStrictEqual(selection.modules, pilotModules)
      && isDeepStrictEqual(paths, pin.paths), 'TERMS_PILOT_REPORTER_SCOPE_INVALID');
    return;
  }
  if (pin) {
    const monthly = pin === MONTHLY_OFFICE_REPORTER_RELEASE;
    const dashboard = pin === DASHBOARD_REPORTER_RELEASE;
    const nomB = pin === NOM_B_WEEKLY_REPORTER_RELEASE;
    const cia = pin === CIA_REPORTER_RELEASE;
    const backlog = pin === BACKLOG_APP_REPORTER_RELEASE || pin === WEEKLY_OUTCOME_RELEASE || pin === DASHBOARD_CLEAR_RELEASE || pin === WEEKLY_COVERAGE_RELEASE || pin === BUYER_SCOPE_RELEASE
      || pin === WEEKLY_CUTOFF_RELEASE
      || pin === DIRECT_FILING_RELEASE || pin === FIXED_EXTRA_COST_RELEASE
      || pin === REVIEWED_ROSTER_RELEASE;
    const automation = pin === AUTOMATION_REPORTER_RELEASE;
    const releaseList = automation || pin === RELEASE_LIST_REPORTER_RELEASE;
    const migrationPin = nomB ? nomBWeeklyAdapterPin : automation ? AUTOMATION_MIGRATION_PIN : releaseList ? RELEASE_LIST_MIGRATION_PIN : null;
    const requiredModules = backlog ? backlogModules : cia || releaseList ? ['cashflow_forecast', 'dashboard', 'markets', 'settings', 'buyer_invoices']
      : monthly || dashboard || nomB ? ['cashflow_forecast', 'dashboard', 'markets', 'settings']
      : ['cashflow_forecast', 'buyer_invoices', 'incoming_payments'];
    enforce(matchesReporterContinuation({ runtimeProfile: profile, releaseId, candidate, previous }, pin)
      && (migrationPin ? exactSingleMigrationPrerequisites(prerequisites, migrationPin) : prerequisites === null)
      && reportingActorHash === STAFF_PAYMENT_REPORTER_PREDECESSOR.reportingActorHash
      && reporterConfigDigest === STAFF_PAYMENT_REPORTER_PREDECESSOR.reporterConfigDigest
      && selection?.salesforce === false && selection.database === Boolean(migrationPin) && selection.broad === true && selection.normalRole === true
      && Array.isArray(selection.modules) && (!backlog || selection.modules.length === backlogModules.length)
      && requiredModules.every(id => selection.modules.includes(id))
      && Array.isArray(paths) && paths.length === pin.paths.length && pin.paths.every(path => paths.includes(path)),
    backlog ? 'BACKLOG_APP_REPORTER_CONTINUITY_SCOPE_INVALID'
      : monthly ? 'MONTHLY_OFFICE_REPORTER_CONTINUITY_SCOPE_INVALID'
      : dashboard ? 'DASHBOARD_REPORTER_CONTINUITY_SCOPE_INVALID' : nomB ? 'NOM_B_WEEKLY_REPORTER_CONTINUITY_SCOPE_INVALID'
      : cia ? 'CIA_REPORTER_CONTINUITY_SCOPE_INVALID' : releaseList ? 'RELEASE_LIST_REPORTER_CONTINUITY_SCOPE_INVALID'
      : 'DOLPHIN_REPORTER_CONTINUITY_SCOPE_INVALID');
    return;
  }
  if (profile === undefined) return;
  if (profile === TRADE_FX_DEDICATED_REPORTER_PROFILE) {
    const plan = prerequisites?.plan;
    if (plan?.staffPaymentCarryForward !== undefined) {
      const baseline = STEM_FIXED_STAFF_PAYMENT_BASELINE;
      const layoutPreservation = releaseId === stemFixedPaymentLayoutReleaseId;
      enforce(plan.staffPaymentCarryForward === true && plan.staffPaymentOption1 === undefined
        && plan.deferSchemaDependentSmoke !== true && plan.deferredModules === undefined
        && plan.backwardCompatible === true
        && prerequisites.adapter === (layoutPreservation ? 'stem-fixed-scoped-bundle' : 'stem-fixed-complete-source')
        && candidate?.sha === baseline.candidateSha && previous?.sha === baseline.sha
        && previous.deploymentId === baseline.deploymentId
        && (releaseId === baseline.releaseId && plan.stemFixedPreQatClosureId === undefined
          || releaseId === stemFixedUnitSuccessorId && Number.isSafeInteger(plan.stemFixedPreQatClosureId)
            && plan.stemFixedPreQatClosureId > 0
          || layoutPreservation && exactStemFixedPaymentLayoutPlan(plan))
        && reportingActorHash === STAFF_PAYMENT_REPORTER_PREDECESSOR.reportingActorHash
        && reporterConfigDigest === STAFF_PAYMENT_REPORTER_PREDECESSOR.reporterConfigDigest
        && selection?.salesforce === true && selection.database === false && selection.normalRole === true
        && selection.modules.includes('cashflow_forecast')
        && Array.isArray(paths) && paths.length === stemFixedPaths.length
        && stemFixedPaths.every(path => paths.includes(path)), 'STEM_FIXED_STAFF_PAYMENT_CONTINUITY_SCOPE_INVALID');
      return;
    }
    if (plan?.staffPaymentOption1 !== undefined) {
      const predecessor = STAFF_PAYMENT_REPORTER_PREDECESSOR;
      const scope = plan.staffPaymentOption1;
      const hash = value => /^[a-f0-9]{64}$/u.test(value || '');
      const activation = scope?.activation;
      const bootstrapSuccessor = releaseId === staffPaymentBootstrapPin.successorReleaseId;
      const stageRecovery = isStaffPaymentStageRecovery({ releaseId });
      const adoption = plan.deveeBootstrapAdoption;
      const exactMode = activation === undefined
        ? Object.keys(scope || {}).sort().join(',') === 'candidateSha,sourceDigest'
          && plan.deferSchemaDependentSmoke === false && plan.deferredModules === undefined
        : Object.keys(scope || {}).sort().join(',') === 'activation,candidateSha,sourceDigest'
          && exactStaffPaymentActivation(activation) && (stageRecovery
            ? plan.deferSchemaDependentSmoke === false && plan.deferredModules === undefined
            : plan.deferSchemaDependentSmoke === true
          && Array.isArray(plan.deferredModules) && plan.deferredModules.length === 1
          && plan.deferredModules[0] === 'cashflow_forecast');
      enforce(exactMode
        && /^[a-f0-9]{40}$/u.test(candidate?.sha || '') && candidate.sha !== predecessor.sha
        && scope.candidateSha === candidate.sha && hash(candidate.sourceDigest) && scope.sourceDigest === candidate.sourceDigest
        && previous?.sha === predecessor.sha && previous.deploymentId === predecessor.deploymentId
        && reportingActorHash === predecessor.reportingActorHash && reporterConfigDigest === predecessor.reporterConfigDigest
        && (bootstrapSuccessor || stageRecovery ? candidate.sha === staffPaymentBootstrapPin.candidate && activation !== undefined
          && isStaffPaymentBootstrapLocator(adoption)
          : releaseId === 'rapid-' + candidate.sha.slice(0,12) + staffPaymentReleaseSuffix && adoption === undefined)
        && prerequisites.adapter === adapter && plan.backwardCompatible === true
        && hash(plan.salesforceFingerprint) && hash(plan.salesforceSourceTreeHash)
        && hash(plan.bootstrapFingerprint) && selection?.salesforce === true && selection.database === false
        && selection.normalRole === true && selection.modules.includes('markets')
        && Array.isArray(paths) && staffPaymentPaths.every(path => paths.includes(path))
        && (activation === undefined || staffPaymentActivationPaths.every(path => paths.includes(path))),
      'TRADE_FX_STAFF_PAYMENT_SUCCESSOR_SCOPE_INVALID');
      return;
    }
    enforce(candidate?.sha === '36a13b88687d6308d607ba8d29ddb597b2489990'
      && previous?.sha === continuationCandidate && previous.deploymentId === 'dpl_CkxdTEzypv6R7L7HumJW6YvLrrAE'
      && releaseId === 'rapid-36a13b88687d-fx-dedicated-reporter'
      && Array.isArray(paths) && prerequisites === null && !selection?.salesforce && !selection?.database
      && selection?.normalRole && selection.modules.includes('markets'), 'TRADE_FX_DEDICATED_REPORTER_SCOPE_INVALID');
    return;
  }
  if (profile === TRADE_FX_CONTINUATION_RUNTIME_PROFILE) {
    enforce(candidate.sha === continuationCandidate && previous.sha === continuationCandidate
      && previous.deploymentId === continuationDeployment && releaseId === 'rapid-61b883c04f0e-fx-runtime-continuation'
      && Array.isArray(paths) && paths.length === 0 && prerequisites === null
      && !selection.salesforce && !selection.database && selection.normalRole && selection.modules.includes('markets'),
    'TRADE_FX_RUNTIME_CONTINUATION_SCOPE_INVALID');
    return;
  }
  enforce(Object.hasOwn(candidateShas,profile) && candidateShas[profile].includes(candidate.sha) && previous.sha === foundationSha
    && selection.salesforce && !selection.database && selection.normalRole && selection.modules.includes('markets')
    && prerequisites?.adapter === adapter, 'TRADE_FX_RUNTIME_PROFILE_SCOPE_INVALID');
  const exact = [nativePdfSuccessor, qatFixtureSuccessor].find(pin => pin.sha === candidate.sha);
  if (exact) {
    enforce(prerequisites.plan?.salesforceFingerprint === exact.salesforceFingerprint
      && prerequisites.plan?.salesforceSourceTreeHash === exact.salesforceSourceTreeHash
      && (exact !== qatFixtureSuccessor || Number.isSafeInteger(prerequisites.plan.invoiceQatFixtureRecoveryReceiptId)
        && prerequisites.plan.invoiceQatFixtureRecoveryReceiptId > 0),
    'TRADE_FX_RUNTIME_PROFILE_SCOPE_INVALID');
  }
}

/** These values belong to the staged deployment. No project environment write is required. */
export function tradeFxRuntimeProfileArgs(manifest, manifestHash) {
  if (manifest.runtimeProfile === undefined && !isDisputeHandoffQualification(manifest.releaseId)) return [];
  const continuityArgs = [
    ...(usesContractRegister(manifest) ? ['--env', 'FCOS_CONTRACT_REGISTER=enabled'] : []),
    ...(carriesTermsPilot(manifest) ? ['--env', 'FCOS_TERMS_MODE=pilot',
      '--env', 'FCOS_TERMS_MANAGER_SHA256=f908ea75b4885600c32b912706ec6e24c3dcb30cf95b29b185e81877c25b74ce'] : []),
    ...(isDisputeHandoffContinuation(manifest) || isDisputeHandoffQualification(manifest?.releaseId)
      || isIssuedReceivableFollowup(manifest) || isDisabledNomBFilingClient(manifest) || isHkAgentChargeReview(manifest) || isGmDirectChargeReview(manifest) ? ['--env', 'FCOS_ENABLE_NOMINATION_FILING=false'] : []),
  ];
  if (manifest.runtimeProfile === undefined) {
    validateTradeFxRuntimeProfile(undefined, manifest);
    return continuityArgs;
  }
  const { environment, runtimeDigest } = runtimeIdentity(manifest);
  const staffPaymentActivation = activatesStaffPaymentReporter(manifest);
  const staffPaymentContinuity = retainsStaffPaymentReporter(manifest) || inheritsStemFixedReporter(manifest);
  if (staffPaymentActivation || staffPaymentContinuity) {
    enforce(typeof manifestHash === 'string' && /^[a-f0-9]{64}$/u.test(manifestHash), 'STAFF_PAYMENT_STAGE_MANIFEST_HASH_REQUIRED');
  }
  return [
    ...continuityArgs,
    ...Object.entries(environment).flatMap(([key,value]) => ['--env', key + '=' + value]),
    '--meta', 'fcosRapidTradeFxRuntimeDigest=' + runtimeDigest,
    ...(usesTradeFxDedicatedReporter(manifest) ? [
      '--env', 'FCOS_TRADE_FX_DEDICATED_REPORTER=true',
      '--env', 'FCOS_TRADE_FX_REPORTER_ACTOR_HASH=' + manifest.reportingActorHash,
      '--meta', 'fcosRapidTradeFxReporterDigest=' + reporterDigest(manifest),
    ] : []),
    ...(staffPaymentActivation || staffPaymentContinuity ? [
      '--env', 'FCOS_ENABLE_TRADE_STAFF_PAYMENT_READ=true',
      '--env', 'FCOS_STAFF_PAYMENT_MANIFEST_HASH=' + manifestHash,
      '--env', 'FCOS_STAFF_PAYMENT_WORKFLOW_SHA=' + (staffPaymentContinuity
        ? manifest.controllerSha : manifest.prerequisites.plan.staffPaymentOption1.activation.dispatcherSha),
    ] : usesStaffPaymentReporterSuccessor(manifest) ? ['--env', 'FCOS_ENABLE_TRADE_STAFF_PAYMENT_READ=false'] : []),
  ];
}

export function tradeFxRuntimeProfileBinding(manifest) {
  if (manifest.runtimeProfile === undefined) return {};
  return { tradeFxRuntimeDigest:runtimeIdentity(manifest).runtimeDigest,
    ...(usesTradeFxDedicatedReporter(manifest) ? { tradeFxReporterDigest:reporterDigest(manifest) } : {}) };
}

export function assertTradeFxRuntimeDeployment(manifest, observed) {
  if (manifest.runtimeProfile === undefined) return;
  const { tradeFxRuntimeDigest, tradeFxReporterDigest } = tradeFxRuntimeProfileBinding(manifest);
  enforce(observed?.tradeFxRuntimeDigest === tradeFxRuntimeDigest
    && (tradeFxReporterDigest === undefined || observed?.tradeFxReporterDigest === tradeFxReporterDigest), 'TRADE_FX_RUNTIME_DEPLOYMENT_BINDING_MISMATCH');
}

export function assertTradeFxRuntimeContinuity(manifest, current) {
  const binding = tradeFxRuntimeProfileBinding(manifest);
  if (current.tradeFxRuntimeDigest !== undefined)
    enforce(binding.tradeFxRuntimeDigest === current.tradeFxRuntimeDigest, 'TRADE_FX_ACTIVE_RUNTIME_WOULD_BE_LOST');
  if (current.tradeFxReporterDigest !== undefined)
    enforce(binding.tradeFxReporterDigest === current.tradeFxReporterDigest, 'TRADE_FX_ACTIVE_REPORTER_WOULD_BE_LOST');
}

export async function requireTradeFxRuntimeAdmission({ manifest, manifestHash, phase, verify, staged }) {
  if (isDisabledNomBFilingClient(manifest)) enforce(phase === 'stage', 'NOM_B_FILING_CLIENT_STAGE_ONLY');
  if (isDisputeHandoffQualification(manifest.releaseId)) {
    enforce(phase === 'handover-qualification' && manifest.runtimeProfile === undefined,
      'DISPUTE_HANDOFF_CONTROLLER_QUALIFICATION_ONLY');
    validateTradeFxRuntimeProfile(undefined, manifest);
    return;
  }
  if (isReleaseListControllerQualification(manifest)) {
    enforce(phase === 'handover-qualification' && manifest.runtimeProfile === undefined,
      'RELEASE_LIST_CONTROLLER_QUALIFICATION_ONLY');
    return;
  }
  if (manifest.runtimeProfile === undefined) return;
  enforce(typeof verify === 'function', 'TRADE_FX_RUNTIME_ACTIVATION_NOT_ADMITTED');
  const proof = await verify({ manifest, manifestHash, phase, ...(staged ? { staged } : {}) });
  const { tradeFxRuntimeDigest, tradeFxReporterDigest } = tradeFxRuntimeProfileBinding(manifest);
  const observedAt = Date.parse(proof?.observedAt);
  const age = Date.now() - observedAt;
  enforce(manifestHash && proof?.manifestHash === manifestHash
    && Number.isFinite(observedAt) && age >= 0 && age <= 60_000
    && proof.phase === phase && proof.profile === manifest.runtimeProfile && proof.tradeFxRuntimeDigest === tradeFxRuntimeDigest
    && proof.candidateSha === manifest.candidate.sha && proof.buildId === manifest.build.buildId
    && proof.previousDeploymentId === manifest.previous.deploymentId && proof.businessWrites === 0
    && (tradeFxReporterDigest === undefined || proof.tradeFxReporterDigest === tradeFxReporterDigest),
  'TRADE_FX_RUNTIME_ACTIVATION_NOT_ADMITTED');
  if (phase !== 'reporting-readiness') return;
  const { query, settings } = proof;
  const orgId = fcosSalesforceEnvironment('production').orgId;
  const signed = usesTradeFxSignedRuntime(manifest);
  const reviewedActorHash = signed && typeof proof.runtimeActorId === 'string'
    ? createHash('sha256').update(proof.runtimeActorId.slice(0,15)).digest('hex') : null;
  const queryable = query?.orgId === orgId && query.actorId === proof.runtimeActorId
    && query.completeEmptyProjection === true && query.businessWrites === 0;
  enforce(staged?.id && proof.deploymentId === staged.id && /^005[a-zA-Z0-9]{15}$/u.test(proof.runtimeActorId)
    && (signed ? reviewedActorHash === manifest.reportingActorHash : queryable) && settings?.orgId === orgId && settings.valuationEnabled === false && settings.valuationEntryEnabled === false
    && settings.reportingGrantVerified === true && settings.reportingActorId === proof.runtimeActorId
    && settings.businessWrites === 0, 'TRADE_FX_REPORTING_READINESS_UNVERIFIED');
  return { deploymentId:staged.id, buildId:manifest.build.buildId, manifestHash, observedAt:proof.observedAt,
    ...(signed ? { reportingActorHash:reviewedActorHash } : { queryable:true }), businessEntryClosed:true, reportingGrantVerified:true, businessWrites:0 };
}

export async function requireSignedTradeFxLiveReadiness({ manifest, staged, manifestHash, reportingActorHash, collect }) {
  if (!usesTradeFxSignedRuntime(manifest)) return undefined;
  enforce(typeof collect === 'function', 'TRADE_FX_SIGNED_RUNTIME_READINESS_UNVERIFIED');
  enforce(reportingActorHash === manifest.reportingActorHash && /^[a-f0-9]{64}$/u.test(reportingActorHash), 'TRADE_FX_SIGNED_RUNTIME_READINESS_UNVERIFIED');
  const proof = await collect({ manifest, staged, reportingActorHash });
  enforce(proof?.actorHash === reportingActorHash && proof.deploymentId === staged.id && proof.buildId === manifest.build.buildId
    && proof.manifestHash === manifestHash && proof.completeEmptyProjection === true
    && proof.entryClosedDuringProbe === true && typeof proof.cashWitnessAbsent === 'boolean' && proof.businessWrites === 0,
  'TRADE_FX_SIGNED_RUNTIME_READINESS_UNVERIFIED');
  return { completeEmptyProjection:true, entryClosedDuringProbe:true, cashWitnessAbsent:proof.cashWitnessAbsent, businessWrites:0 };
}

export async function collectTradeFxStagedDenials({ manifest, staged, fetchImpl = fetch, bypass }) {
  if (manifest.runtimeProfile === undefined) return undefined;
  assertTradeFxRuntimeDeployment(manifest, staged);
  const origin = canonicalFcosE2eCandidateUrl(staged.url);
  enforce(new URL(origin).origin !== manifest.targets.origin && (!bypass || /^[a-zA-Z0-9]{32}$/.test(bypass)),
    'TRADE_FX_STAGE_DENIALS_UNVERIFIED');
  try {
    const probe = async (path, payload) => {
      const response = await fetchImpl(new URL(path, origin), {
        method:'POST', redirect:'error', cache:'no-store', credentials:'omit', signal:AbortSignal.timeout(12_000),
        headers:{ 'content-type':'application/json', ...(bypass ? { 'x-vercel-protection-bypass':bypass } : {}) },
        body:JSON.stringify(payload),
      });
      return { status:response.status, code:(await response.json())?.code };
    };
    const callbackRequest = usesTradeFxSignedRuntime(manifest) || usesTradeFxRuntimeContinuation(manifest) || usesTradeFxDedicatedReporter(manifest)
      ? { version:3, purpose:'reporting-readiness', deploymentId:staged.id, buildId:manifest.build.buildId, actorHash:'0'.repeat(64) }
      : { purpose:'preview' };
    const [callback, cashReport] = await Promise.all([
      probe('/api/salesforce/company-fx', callbackRequest),
      probe('/api/functions/tradeCashValuationReport', {}),
    ]);
    const denials = { callback, cashReport };
    assertTradeFxStagedDenials(denials);
    return denials;
  } catch {
    throw new Error('TRADE_FX_STAGE_DENIALS_UNVERIFIED');
  }
}

export function requireTradeFxStageDenials(manifest, proof) {
  if (manifest.runtimeProfile === undefined) return;
  try {
    assertTradeFxStagedDenials(proof?.tradeFxStagedDenials);
  } catch {
    throw new Error('TRADE_FX_STAGE_DENIALS_UNVERIFIED');
  }
}

export function verifyTradeFxCanonicalActivation(manifest, live, staged, manifestHash, stagedDenials) {
  if (manifest.runtimeProfile === undefined) return live;
  if (usesTradeFxDedicatedReporter(manifest)) {
    const proof = live.tradeFxDedicatedReporter;
    enforce(proof?.manifestHash === manifestHash && proof.deploymentId === staged.id
      && proof.buildId === staged.buildId && proof.actorHash === manifest.reportingActorHash
      && proof.signedReadVerified === true && proof.businessWrites === 0,
    'TRADE_FX_DEDICATED_REPORTER_LIVE_UNVERIFIED');
    return live;
  }
  if (usesTradeFxRuntimeContinuation(manifest)) {
    const proof = live.tradeFxRuntimeContinuation;
    enforce(proof?.manifestHash === manifestHash && proof.deploymentId === staged.id
      && proof.buildId === staged.buildId && proof.signedReadVerified === true
      && proof.businessWrites === 0, 'TRADE_FX_RUNTIME_CONTINUATION_LIVE_UNVERIFIED');
    return live;
  }
  const { tradeFxCanonicalReadback, ...publicObservation } = live;
  const { tradeFxRuntimeDigest } = tradeFxRuntimeProfileBinding(manifest);
  const { evidence, binding } = tradeFxCanonicalReadback ?? {};
  const validBinding = binding?.manifestHash === manifestHash && binding?.tradeFxRuntimeDigest === tradeFxRuntimeDigest
    && evidence?.expected?.candidateSha === manifest.candidate.sha
    && evidence?.expected?.deploymentId === staged.id && evidence?.expected?.buildId === manifest.build.buildId;
  enforce(validBinding, 'TRADE_FX_CANONICAL_ACTIVATION_UNVERIFIED');
  let result;
  try {
    result = verifyActivationReadback({ ...evidence, stagedDenials });
  } catch {
    throw Object.assign(new Error('TRADE_FX_CANONICAL_ACTIVATION_UNVERIFIED'), { code:'TRADE_FX_CANONICAL_ACTIVATION_UNVERIFIED' });
  }
  return {
    ...publicObservation,
    tradeFxCanonical: {
      tradeFxRuntimeDigest,
      canonicalValuationCases:result.canonicalValuationCases,
      crossOwnerReportCases:result.crossOwnerReportCases,
      observedBeforeBusinessEntry:result.observedBeforeBusinessEntry,
      writesAuthorized:result.writesAuthorized,
    },
  };
}
