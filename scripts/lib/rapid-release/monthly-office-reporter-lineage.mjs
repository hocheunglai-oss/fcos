import { nomBForwardLive, touchesNomBForwardStage } from './outlook-nom-b-forward-stage-pin.mjs';
import { assertAuthorization, digest, isDigest, isSha, requireCondition, targets, validateManifest } from './contract.mjs';
import { assertBuildReceipt, assertSmokeProof } from './engine.mjs';
import { pendingOperations, validateChain } from './journal.mjs';
import { verifyWeeklyConfigurationLineage } from './nom-b-weekly-activation/configuration-lineage.mjs';
import { alignedNomBPilotStage, decemberDashboardPilotRecoveryId, nomBDisabledFilingCandidate, nomBRevisionStage } from './routine-reporter-scope.mjs';
import { AUTOMATION_REPORTER_RELEASE, BACKLOG_APP_REPORTER_RELEASE, CIA_REPORTER_RELEASE,
  ALIGNED_NOM_B_PILOT_LIVE, NOM_B_REVISION_STAGE_LIVE, REVIEWED_ROSTER_RELEASE, isReviewedRosterContinuation, isHkAgentChargeReview, isGmDirectChargeReview, isIssuedReceivableFollowup, isDisputeHandoffContinuation, isAlignedNomBPilotStage, HK_AGENT_CHARGES_LIVE,
  FIXED_EXTRA_COST_RELEASE, isFixedExtraCostContinuation, DIRECT_FILING_RELEASE, isDirectFilingContinuation,
  WEEKLY_CUTOFF_RELEASE, isWeeklyCutoffContinuation,
  BUYER_SCOPE_RELEASE, isBuyerScopeContinuation,
  WEEKLY_COVERAGE_RELEASE, isWeeklyCoverageContinuation,
  DASHBOARD_CLEAR_RELEASE, isDashboardClearContinuation, dedicatedReporterSchemaDigest, INVOICE_ACCEPTANCE_LIVE,
  isBacklogAppReporterContinuation, isWeeklyOutcomeContinuation, WEEKLY_OUTCOME_RELEASE, isCiaReporterContinuation, NOM_B_WEEKLY_REPORTER_RELEASE,
  dashboardObservationRecoveryReleaseId, DASHBOARD_REPORTER_RELEASE, DOLPHIN_REPORTER_RELEASE, inheritsStemFixedReporter,
  isDashboardReporterContinuation, isMonthlyOfficeReporterContinuation, isNomBWeeklyReporterContinuation,
  EXCEPTION_REVIEW_LIVE, isDisabledAfterReview, RENEWAL_LIVE, isExceptionReviewRelease, REGISTER_LIVE, isRenewalScheduler, POST_GM_LIVE, isContractRegister, AI_MODEL_CATALOG_LIVE, AI_MODEL_CATALOG_RELEASE, isBuyerInvoiceOverdueContinuation, isVariableChargePairedGmContinuation, isPostInvoiceGmReasonContinuation,
  NOM_B_POST_PENDING_TRADER_LIVE, PENDING_TRADER_LIVE, PENDING_TRADER_RELEASE, isPendingTraderContinuation, isDashboardSelectedYearLineageRecovery, KEN_NOM_B_WEEKLY_LIVE,
  ELEKTRA_POST_DOLPHIN_LIVE, VARIABLE_CHARGE_PAIRED_GM_RELEASE, isOutlookStartupContinuation, OUTLOOK_STARTUP_BASE_SOURCE,
  isTermsPilot, isEmailRouterDestinationContinuation, isAiModelCatalogContinuation, isOrdinaryAppReporterContinuation, isRoutineAppReporterContinuation, isNomBWeeklyActivationContinuation, isReleaseListAutomation, isReleaseListReporterContinuation, monthlyOfficeWorkbookRecoveryReleaseId,
  RELEASE_LIST_REPORTER_RELEASE, requireTradeFxStageDenials, ROUTINE_SPEED_LIVE,
  TRADE_FX_DEDICATED_REPORTER_PROFILE, tradeFxRuntimeProfileBinding } from './trade-fx-runtime-profile.mjs';

const stemRelease = Object.freeze({
  releaseId: 'rapid-958a485315cc-stem-fixed-payment-layout-preservation',
  manifestHash: 'c5a042e6b4e8e2a3054bdfd8ca253a42d06ffb7e388d6fe95c2884827dd63b0f',
  prepared: 8403108343, promotion: 8403629898, live: 8403744858, completed: 8403745227,
});
const workbookRelease = Object.freeze({
  releaseId: monthlyOfficeWorkbookRecoveryReleaseId,
  manifestHash: '45996215b5e4a3fe3b79ec0be31c551acceedd8a4079e294ebe51c3573d874da',
  prepared: 8415025696, promotion: 8415327211, live: 8415486409, completed: 8415487040,
});
const dolphinRelease = Object.freeze({
  releaseId: DOLPHIN_REPORTER_RELEASE.releaseId,
  manifestHash: 'e3d10a7b055ad07d5cf4a1a4828ff86bdf2a8423a4906a031cbbbf44325a158e',
  prepared: 8420514255, promotion: 8420822548, live: 8420964052, completed: 8420964439,
});
const ciaRelease = Object.freeze({
  releaseId: CIA_REPORTER_RELEASE.releaseId,
  manifestHash: '3c2bd42d29e2fae667aa0dddba27c508a7d60bf0ac352591ae199c85720215c2',
  prepared: 8486392834, smoke: 8486493859, approval: 8486561120, promotion: 8486570833,
  live: 8486664420, completed: 8486664841,
  // This durable approval belongs to native run 48902475074, verified successful on attempt 1.
  runId: 48902475074,
});
const disputeHandoffAnchor = Object.freeze({
  releaseId: 'rapid-sc-legacy-dispute-hosted-acl-v2',
  manifestHash: '3a3f25cbb3fc8596bb7b22d1854c04a805711a22156e0c8670770ec8fe3c53cd',
  prepared: 8995576001, approval: 8995910115, migration: 8995929178, postMigrationSmoke: 8996006139,
  promotion: 8996023848, live: 8996102939, completed: 8996103120, runId: 53055469882,
  completionHash: 'cfd262ea08c4b04017dc247bd9763ae72dc141d841a14c22e849a4fff6e626fa',
  schemaDigest: nomBForwardLive.schemaDigest,
});
const releaseListAnchor = Object.freeze({
  releaseId: RELEASE_LIST_REPORTER_RELEASE.releaseId,
  manifestHash: '768f698284b1c611413e292c6fc0288b8b84646ea274eb0aa4ccd782f6f1a235',
  prepared: 8487970405, approval: 8488098157, migration: 8488114214, postMigrationSmoke: 8488171743,
  promotion: 8488182319, live: 8488255343, completed: 8488255454, runId: 48915833849,
  schemaDigest: ROUTINE_SPEED_LIVE.schemaDigest,
});
const automationAnchor = Object.freeze({
  releaseId: AUTOMATION_REPORTER_RELEASE.releaseId,
  manifestHash: '98f28c5d375515cab66b466b1b43eabd4ad3d9e0241e21968000e197da73d269',
  prepared: 8498577951, approval: 8498757199, migration: 8498772301, postMigrationSmoke: 8498835550,
  promotion: 8498845601, live: 8498921410, completed: 8498921558, runId: 48999143933,
  schemaDigest: INVOICE_ACCEPTANCE_LIVE.schemaDigest,
  completionHash: '29369508c27d8f657c6f4b0b29039189dbe1fcf945f4d54a93b16aa481033a12',
});
const registerAnchor = Object.freeze({
  releaseId: 'rapid-96754bc57725-contract-register',
  manifestHash: '94fe080f38ba38452baf31c914b9f49f2572b852a05d9d1822dc4d9d0b3461b0',
  prepared: 8866090065, approval: 8866307358, migration: 8866330453, postMigrationSmoke: 8866558377,
  promotion: 8866571873, live: 8866658236, completed: 8866658485, runId: 51981827830,
  schemaDigest: REGISTER_LIVE.schemaDigest,
  completionHash: '80969052808f78c0c1147909e9e8f846cbc9ee7738b86d7a43328e713f40b8b9',
});
const postGmAnchor = Object.freeze({
  releaseId: 'rapid-ff7fc24903f5-post-invoice-gm-reason',
  manifestHash: '0dcd9599dd905ec1c590cb08deb8c12af72b84c09169f8578455a01e9ed22628',
  prepared: 8861362545, approval: 8863197269, migration: 8863220831, postMigrationSmoke: 8863423394,
  promotion: 8863439576, live: 8863524825, completed: 8863524992, runId: 51944244058,
  schemaDigest: POST_GM_LIVE.schemaDigest,
  completionHash: 'c53423b54f3485460fc8feba2220369014b648bdbe778a8aee00beb854103994',
});
const pendingTraderAnchor = Object.freeze({
  releaseId: PENDING_TRADER_RELEASE.releaseId,
  manifestHash: '1470e5f2f21ac4e280cef6b3368ab2530534217453de701f938794542f8e6f34',
  prepared: 8727180982, approval: 8730515698, migration: 8730556764, postMigrationSmoke: 8731034497,
  promotion: 8731081539, live: 8731234998, completed: 8731235390, runId: 50805447676,
  schemaDigest: NOM_B_POST_PENDING_TRADER_LIVE.schemaDigest,
  completionHash: '4cebc8c4a05265da2d0532f79358f00db3d950b6f5808fff5bc6ee7f676b6528',
});
const backlogAnchor = Object.freeze({
  releaseId: BACKLOG_APP_REPORTER_RELEASE.releaseId,
  manifestHash: 'd0f5dd2bb207852709e29e065de95978df4328705163a2e65fcf7b86f02e51ec',
  prepared: 8501701281, promotion: 8501819670, live: 8501890559, completed: 8501890828,
});
const termsAnchor = Object.freeze({
  releaseId: 'rapid-1fc5a12704c3-terms-pilot-surface',
  manifestHash: 'e21271b610067245736fbae951fe0ff39eb2d276ab08ea861b8e8feaf73eada4',
  prepared: 8588680073, approval: 8588911919, migration: 8588927749, postMigrationSmoke: 8589002049,
  promotion: 8589017378, live: 8589111216, completed: 8589111401, runId: 49710213803,
  schemaDigest: '40853e288704288e4c9830b3382b4a049fcd5686ac2e34f73a8f6d22b88b8ca5',
  completionHash: '88185ae31712ee93e849dc979c0ae57dc76fe56240bf5cce53538952f78ac6ef',
});
const emailRouterAnchor = Object.freeze({
  "releaseId": "rapid-484bf019ff47-email-router-destination",
  "manifestHash": "4827b3443d2ad32dcff24b0a4057ab7b45688e60e8157307d7ac6e53d61e99fd",
  "prepared": 8593404658,
  "approval": 8593574153,
  "migration": 8593602116,
  "postMigrationSmoke": 8593697512,
  "promotion": 8593716737,
  "live": 8593838931,
  "completed": 8593839414,
  "runId": 49749129896,
  "schemaDigest": "40853e288704288e4c9830b3382b4a049fcd5686ac2e34f73a8f6d22b88b8ca5",
  "completionHash": "1ac588b6a345f41c95491cbc8b8e352d59d4bd4ca9e474a8976feac8bcbc870d"
});
const aiCatalogAnchor = Object.freeze({
  releaseId: AI_MODEL_CATALOG_RELEASE.releaseId,
  manifestHash: '070bcfb87da35e2c75558c8d6d6f0db58b5ef4d1c3b01fc2921d56da0e6e2f37',
  prepared: 8599485969, approval: 8599738713, migration: 8599773497, postMigrationSmoke: 8599893977,
  promotion: 8599917832, live: 8600060835, completed: 8600061127, runId: 49795807406,
  schemaDigest: AI_MODEL_CATALOG_LIVE.schemaDigest,
  completionHash: '845c46da4a901cae0ff1f2a26d9a4accae4ae2a9621387fe716a7e644adb5638',
});
const pairedChargeAnchor = Object.freeze({
  releaseId: VARIABLE_CHARGE_PAIRED_GM_RELEASE.releaseId,
  manifestHash: 'b26f7a461cccac3434147ae289cc8a7e759729d8277aab0a58889763fc86ca50',
  prepared: 8660906654, approval: 8661111858, migration: 8661141510, postMigrationSmoke: 8661239703,
  promotion: 8661259474, live: 8661384590, completed: 8661384921, runId: 50280599137,
  schemaDigest: ELEKTRA_POST_DOLPHIN_LIVE.schemaDigest,
  completionHash: 'd1a84d51c70f7ac03b5f0635833b31cd5c2d6365e39d534dc4651e5b777b203a',
});
const fixedExtraCostAnchor = Object.freeze({
  releaseId: FIXED_EXTRA_COST_RELEASE.releaseId,
  manifestHash: '91cfaf0dc7ac012115781db621e190c13621f4b29351416598a2ca0cacab8ee5',
  prepared: 8524882588, promotion: 8525683293, live: 8525764589, completed: 8525764740,
});
const directFilingAnchor = Object.freeze({
  releaseId: DIRECT_FILING_RELEASE.releaseId,
  manifestHash: 'acfae32717f0a70d61f4699df26f9f349d9d3f1749df6c5a501690f6bf2002bb',
  prepared: 8523318028, promotion: 8524049781, live: 8524131134, completed: 8524131288,
});
const weeklyCutoffAnchor = Object.freeze({
  releaseId: WEEKLY_CUTOFF_RELEASE.releaseId,
  manifestHash: 'cebf40ca0110c12e39903a41d7326d16847f1ec7a8255d72d9afce82b831c8ef',
  prepared: 8516569642, promotion: 8516709196, live: 8516783972, completed: 8516784143,
});
const buyerScopeAnchor = Object.freeze({
  releaseId: BUYER_SCOPE_RELEASE.releaseId,
  manifestHash: '743562ae30d0cbc96758daf044be285b8c02ad295ec595dcbae457607f4aecba',
  prepared: 8511955794, promotion: 8515983586, live: 8516057265, completed: 8516057451,
});
const weeklyCoverageAnchor = Object.freeze({
  releaseId: WEEKLY_COVERAGE_RELEASE.releaseId,
  manifestHash: 'a771e6dc8266005d536db0d38c6c59d25896326b6b6738015e466fe45b8a8884',
  prepared: 8510922760, promotion: 8511302465, live: 8511370644, completed: 8511370751,
});
const dashboardAnchor = Object.freeze({
  releaseId: DASHBOARD_CLEAR_RELEASE.releaseId,
  manifestHash: '2ed2e231664711e0bcbf1199a69e66dd183dc6fb3377aa2553505b62b1de351f',
  prepared: 8509945788, promotion: 8510191402, live: 8510264300, completed: 8510264491,
});
const weeklyAnchor = Object.freeze({
  releaseId: WEEKLY_OUTCOME_RELEASE.releaseId,
  manifestHash: 'c04e7dc1577cceeeeeebf6bc3e00e2174c28ae54001d45abcaa7b2ef8076b222',
  prepared: 8506800077, promotion: 8507145720, live: 8507212439, completed: 8507212587,
});
const kenNomBPublished = Object.freeze({
  releaseId: 'rapid-927fc90ac98d-routine-app-v1',
  manifestHash: 'bfdeff252f79ec1d43db3e1e3507d1374ff90233cfa8a4320bb7e1450c73fb2e',
  prepared: 8721083309, promotion: 8721531329, live: 8721667948, completed: 8721668356,
});
const ordinaryLineageError = 'ORDINARY_APP_REPORTER_PREDECESSOR_UNVERIFIED';
const maximumOrdinaryPredecessors = 64;
const environment = 'fcos-release-journal-v1';
const monthlyError = 'MONTHLY_OFFICE_REPORTER_PREDECESSOR_UNVERIFIED';

function usesOrdinaryReporterLineage(manifest) {
  return isDisputeHandoffContinuation(manifest) || isExceptionReviewRelease(manifest) || isRenewalScheduler(manifest) || isContractRegister(manifest) || isPostInvoiceGmReasonContinuation(manifest) || isPendingTraderContinuation(manifest) || isVariableChargePairedGmContinuation(manifest) || isAiModelCatalogContinuation(manifest) || isEmailRouterDestinationContinuation(manifest) || isTermsPilot(manifest) || isOrdinaryAppReporterContinuation(manifest) || isRoutineAppReporterContinuation(manifest) || isNomBWeeklyActivationContinuation(manifest)
    || isReleaseListAutomation(manifest)
    || isBacklogAppReporterContinuation(manifest) || isWeeklyOutcomeContinuation(manifest) || isDashboardClearContinuation(manifest)
    || isWeeklyCoverageContinuation(manifest) || isBuyerScopeContinuation(manifest)
    || isWeeklyCutoffContinuation(manifest)
    || isDirectFilingContinuation(manifest) || isFixedExtraCostContinuation(manifest)
    || isReviewedRosterContinuation(manifest);
}

export async function readMonthlyOfficeReporterPredecessor({ github, manifest }) {
  requireCondition(isMonthlyOfficeReporterContinuation(manifest), monthlyError);
  return readStemFixedReporterPredecessor({ github, manifest });
}

export async function readStemFixedReporterPredecessor({ github, manifest }) {
  const error = isMonthlyOfficeReporterContinuation(manifest) ? monthlyError : 'STEM_FIXED_REPORTER_PREDECESSOR_UNVERIFIED';
  requireCondition(inheritsStemFixedReporter(manifest), error);
  const releaseListSuccessor = usesOrdinaryReporterLineage(manifest)
    ? (await readOrdinaryReporterLineage({ github, manifest })).anchor : manifest;
  const ciaSuccessor = isReleaseListReporterContinuation(releaseListSuccessor)
    ? await readCiaReporterPredecessor({ github, manifest: releaseListSuccessor }) : releaseListSuccessor;
  const current = isCiaReporterContinuation(ciaSuccessor)
    ? await readNomBReporterPredecessor({ github, manifest: ciaSuccessor }) : ciaSuccessor;
  const dolphinSuccessor = isNomBWeeklyReporterContinuation(current)
    ? await readDashboardReporterPredecessor({ github, manifest: current }) : current;
  const workbookSuccessor = isDashboardReporterContinuation(dolphinSuccessor)
    ? await readCompletedReporter({ github, manifest: dolphinSuccessor, pin: dolphinRelease, error }) : dolphinSuccessor;
  const stemSuccessor = isMonthlyOfficeReporterContinuation(workbookSuccessor)
    ? workbookSuccessor : await readCompletedReporter({ github, manifest: workbookSuccessor, pin: workbookRelease, error });
  requireCondition(isMonthlyOfficeReporterContinuation(stemSuccessor), error);
  return readCompletedReporter({ github, manifest: stemSuccessor, pin: stemRelease, error });
}

export async function readCiaReporterPredecessor({ github, manifest }) {
  const error = 'CIA_REPORTER_PREDECESSOR_UNVERIFIED';
  requireCondition(isReleaseListReporterContinuation(manifest), error);
  const { repository, account } = targets();
  const { sha, deploymentId, schemaDigest, configurationDigest } = manifest.previous;
  const records = await github.pages(`/repos/${repository}/deployments?environment=${environment}&sha=${sha}&per_page=100`);
  const observed = findCompletedReporterPin({ records, deploymentId, error });
  requireCondition(Object.keys(observed).every(key => observed[key] === ciaRelease[key]), error);
  const { original } = verifyCompletedReporter({ records, manifest, pin: ciaRelease, error, bindOriginal: true });
  const smoke = records.find(row => row.id === ciaRelease.smoke)?.payload;
  const approval = records.find(row => row.id === ciaRelease.approval)?.payload;
  const promotion = records.find(row => row.id === ciaRelease.promotion).payload;
  const live = records.find(row => row.id === ciaRelease.live).payload;
  const { buildId } = original.build;
  const belongsToRelease = (record, event) => record?.event === event && record.releaseId === ciaRelease.releaseId
    && record.manifestHash === ciaRelease.manifestHash;
  requireCondition(isCiaReporterContinuation(original) && original.previous.configurationDigest === configurationDigest
    && original.previous.schemaDigest === schemaDigest && original.prerequisites === null
    && records.filter(row => row.payload?.releaseId === ciaRelease.releaseId).every(row =>
      !/^(?:prerequisites|rollback)\.|^release\.terminated$/u.test(row.payload.event))
    && belongsToRelease(smoke, 'smoke.passed') && belongsToRelease(approval, 'approval.accepted')
    && smoke.sequence < approval.sequence && approval.sequence < promotion.sequence
    && smoke.data.passed === true && smoke.data.deploymentId === deploymentId && smoke.data.buildId === buildId
    && smoke.data.businessWrites === 0 && smoke.data.restrictedAccess === true && smoke.data.normalRole === true
    && ['downloadVerified', 'tabsVerified', 'monthlyRowsVerified', 'hongKongCutoffVerified', 'outlinesVerified']
      .every(key => smoke.data.monthlyOffice?.[key] === true)
    && approval.data.nativeReviewVerified === true && approval.data.reviewer === account
    && approval.data.environment === 'fcos-production-release' && approval.data.runId === ciaRelease.runId
    && approval.data.candidateSha === sha && approval.data.manifestHash === ciaRelease.manifestHash
    && approval.data.deploymentId === deploymentId && approval.data.buildId === buildId
    && approval.data.previousDeploymentId === original.previous.deploymentId
    && live.data.tradeFxDedicatedReporter.buildId === buildId, error);
  requireTradeFxStageDenials(original, smoke.data);
  return original;
}

export async function readNomBReporterPredecessor({ github, manifest }) {
  const error = 'NOM_B_REPORTER_PREDECESSOR_UNVERIFIED';
  requireCondition(isCiaReporterContinuation(manifest), error);
  const { repository } = targets();
  const { sha, deploymentId, schemaDigest, configurationDigest } = manifest.previous;
  const records = await github.pages(`/repos/${repository}/deployments?environment=${environment}&sha=${sha}&per_page=100`);
  const pin = findCompletedReporterPin({ records, deploymentId, error });
  requireCondition(pin.releaseId === NOM_B_WEEKLY_REPORTER_RELEASE.releaseId
    && pin.manifestHash === '9e30ff818dce31898c7a43424d7496d518b0dd28e39a74060d9354b1779a3b67'
    && pin.promotion === 8430770285 && pin.live === 8430864519 && pin.completed === 8430864803, error);
  const { original } = verifyCompletedReporter({ records, manifest, pin, error, bindOriginal: true });
  const migration = records.find(row => row.id === 8430682313)?.payload;
  const promotion = records.find(row => row.id === pin.promotion)?.payload;
  requireCondition(isNomBWeeklyReporterContinuation(original) && original.previous.configurationDigest === configurationDigest
    && migration?.event === 'prerequisites.result' && migration.releaseId === pin.releaseId
    && migration.manifestHash === pin.manifestHash && migration.sequence < promotion.sequence
    && dedicatedReporterSchemaDigest(original, 'promote', pin.manifestHash, migration.data) === schemaDigest, error);
  return original;
}

export async function readDashboardReporterPredecessor({ github, manifest }) {
  const error = 'DASHBOARD_REPORTER_PREDECESSOR_UNVERIFIED';
  const { repository } = targets();
  const { sha, deploymentId, schemaDigest, configurationDigest } = manifest.previous;
  requireCondition(sha === DASHBOARD_REPORTER_RELEASE.candidate.sha && /^dpl_[A-Za-z0-9]+$/u.test(deploymentId), error);
  const records = await github.pages(`/repos/${repository}/deployments?environment=${environment}&sha=${sha}&per_page=100`);
  const pin = findCompletedReporterPin({ records, deploymentId, error });
  requireCondition([DASHBOARD_REPORTER_RELEASE.releaseId, dashboardObservationRecoveryReleaseId].includes(pin.releaseId), error);
  const { original: dashboard } = verifyCompletedReporter({ records, manifest, pin, error, bindOriginal: true });
  requireCondition(isDashboardReporterContinuation(dashboard)
    && dashboard.previous.schemaDigest === schemaDigest && dashboard.previous.configurationDigest === configurationDigest, error);
  return dashboard;
}

async function readCompletedReporter({ github, manifest, pin, error }) {
  const { repository } = targets();
  const records = await github.pages(`/repos/${repository}/deployments?environment=${environment}&sha=${manifest.previous.sha}&per_page=100`);
  return verifyCompletedReporter({ records, manifest, pin, error }).original;
}

// Read-only evidence for qualifying ordinary application releases. The caller
// supplies the trusted provider observation; this never authorizes a release
// or treats candidate-declared runtime and reporter settings as capabilities.
export async function readVerifiedReporterPredecessor({ github, manifest, current }) {
  const error = 'LIVE_REPORTER_PREDECESSOR_UNVERIFIED';
  const { repository } = targets();
  const { sha, deploymentId, schemaDigest, configurationDigest } = manifest.previous;
  const age = Date.now() - Date.parse(current?.observedAt);
  requireCondition(manifest.runtimeProfile === TRADE_FX_DEDICATED_REPORTER_PROFILE && current?.sha === sha
    && isSha(sha) && /^dpl_[A-Za-z0-9]+$/u.test(deploymentId)
    && isDigest(schemaDigest) && isDigest(configurationDigest) && age >= 0 && age <= 120_000
    && current.currentDeploymentId === deploymentId && current.schemaDigest === schemaDigest
    && current.configurationDigest === configurationDigest
    && isDigest(current.tradeFxRuntimeDigest) && isDigest(current.tradeFxReporterDigest), error);
  if (manifest.releaseId === REVIEWED_ROSTER_RELEASE.releaseId || manifest.candidate?.sha === REVIEWED_ROSTER_RELEASE.candidate.sha) {
    requireCondition(isReviewedRosterContinuation(manifest), error);
  }
  if (manifest.releaseId === FIXED_EXTRA_COST_RELEASE.releaseId || manifest.candidate?.sha === FIXED_EXTRA_COST_RELEASE.candidate.sha) {
    requireCondition(isFixedExtraCostContinuation(manifest), error);
  }
  if (manifest.releaseId === DIRECT_FILING_RELEASE.releaseId || manifest.candidate?.sha === DIRECT_FILING_RELEASE.candidate.sha) {
    requireCondition(isDirectFilingContinuation(manifest), error);
  }
  if (manifest.releaseId === WEEKLY_CUTOFF_RELEASE.releaseId || manifest.candidate?.sha === WEEKLY_CUTOFF_RELEASE.candidate.sha) {
    requireCondition(isWeeklyCutoffContinuation(manifest), error);
  }
  if (manifest.releaseId === BUYER_SCOPE_RELEASE.releaseId || manifest.candidate?.sha === BUYER_SCOPE_RELEASE.candidate.sha) {
    requireCondition(isBuyerScopeContinuation(manifest), error);
  }
  if (manifest.releaseId === WEEKLY_COVERAGE_RELEASE.releaseId || manifest.candidate?.sha === WEEKLY_COVERAGE_RELEASE.candidate.sha) {
    requireCondition(isWeeklyCoverageContinuation(manifest), error);
  }
  if (manifest.releaseId === DASHBOARD_CLEAR_RELEASE.releaseId || manifest.candidate?.sha === DASHBOARD_CLEAR_RELEASE.candidate.sha) {
    requireCondition(isDashboardClearContinuation(manifest), error);
  }
  if (manifest.releaseId === WEEKLY_OUTCOME_RELEASE.releaseId || manifest.candidate?.sha === WEEKLY_OUTCOME_RELEASE.candidate.sha) {
    requireCondition(isWeeklyOutcomeContinuation(manifest), error);
  }
  if (manifest.releaseId === BACKLOG_APP_REPORTER_RELEASE.releaseId
    || manifest.candidate?.sha === BACKLOG_APP_REPORTER_RELEASE.candidate.sha) {
    requireCondition(isBacklogAppReporterContinuation(manifest), error);
  }
  if (usesOrdinaryReporterLineage(manifest)) {
    const binding = tradeFxRuntimeProfileBinding(manifest);
    requireCondition(current.tradeFxRuntimeDigest === binding.tradeFxRuntimeDigest
      && current.tradeFxReporterDigest === binding.tradeFxReporterDigest, error);
    const { immediate } = await readOrdinaryReporterLineage({ github, manifest });
    requireCondition(Date.now() - Date.parse(current.observedAt) <= 120_000, error);
    return immediate;
  }
  const records = await github.pages(`/repos/${repository}/deployments?environment=${environment}&sha=${sha}&per_page=100`);
  const pin = findCompletedReporterPin({ records, deploymentId, error });
  return verifyCompletedReporter({ records, manifest, pin, error, current }).original;
}

async function readOrdinaryReporterLineage({ github, manifest }) {
  validateManifest(manifest);
  const error = ordinaryLineageError;
  const { repository } = targets();
  const seenShas = new Set([manifest.candidate.sha]);
  const seenDeployments = new Set();
  let successor = manifest;
  let immediate, termsRecovery, crossedWeeklyActivation = false;
  for (let depth = 0; depth <= maximumOrdinaryPredecessors; depth += 1) {
    const { sha, deploymentId, configurationDigest, schemaDigest } = successor.previous;
    const atAnchor = sha === ROUTINE_SPEED_LIVE.sha && deploymentId === ROUTINE_SPEED_LIVE.deploymentId;
    // Only a verified release edge may change the expected dependency lock.
    const requiresFixedExtraCost = isReviewedRosterContinuation(successor);
    const requiresDirectFiling = isFixedExtraCostContinuation(successor);
    const requiresCutoff = isDirectFilingContinuation(successor);
    const requiresBuyerScope = isWeeklyCutoffContinuation(successor);
    const requiresCoverage = isBuyerScopeContinuation(successor);
    const requiresDashboard = isWeeklyCoverageContinuation(successor);
    const requiresWeekly = isDashboardClearContinuation(successor);
    const requiresBacklog = isWeeklyOutcomeContinuation(successor);
    const requiresTerms = isEmailRouterDestinationContinuation(successor);
    const requiresEmailRouter = isAiModelCatalogContinuation(successor);
    const requiresAiCatalog = isBuyerInvoiceOverdueContinuation(successor);
    const crossesBacklogLock = isBacklogAppReporterContinuation(successor);
    const crossesOutlookStartupLock = isOutlookStartupContinuation(successor);
    const requiresKenNomB = isPendingTraderContinuation(successor);
    const requiresPendingTrader = (successor.candidate.sha === nomBDisabledFilingCandidate || isDashboardSelectedYearLineageRecovery(successor))
      && isRoutineAppReporterContinuation(successor)
      && sha === NOM_B_POST_PENDING_TRADER_LIVE.sha && deploymentId === NOM_B_POST_PENDING_TRADER_LIVE.deploymentId;
    const requiresPairedCharge = isRoutineAppReporterContinuation(successor) && sha === ELEKTRA_POST_DOLPHIN_LIVE.sha;
    const requiresForwardNomB = touchesNomBForwardStage(successor);
    const migrationAnchor = requiresForwardNomB ? disputeHandoffAnchor : isRenewalScheduler(successor) ? registerAnchor : isContractRegister(successor) ? postGmAnchor : requiresPendingTrader ? pendingTraderAnchor : requiresPairedCharge ? pairedChargeAnchor : requiresAiCatalog ? aiCatalogAnchor : requiresEmailRouter ? emailRouterAnchor : requiresTerms ? termsAnchor
      : crossesBacklogLock ? automationAnchor : atAnchor ? releaseListAnchor : undefined;
    requireCondition(!seenShas.has(sha) && !seenDeployments.has(deploymentId)
      && (atAnchor || depth < maximumOrdinaryPredecessors), error);
    seenShas.add(sha);
    seenDeployments.add(deploymentId);
    const records = await github.pages(`/repos/${repository}/deployments?environment=${environment}&sha=${sha}&per_page=100`);
    const pin = findCompletedReporterPin({ records, deploymentId, error });
    if (requiresKenNomB) requireCondition(Object.entries(kenNomBPublished).every(([key, value]) => pin[key] === value)
      && Object.entries(PENDING_TRADER_LIVE).every(([key, value]) => successor.previous[key] === value), error);
    if (requiresFixedExtraCost) requireCondition(Object.entries(fixedExtraCostAnchor).every(([key, value]) => pin[key] === value), error);
    if (requiresDirectFiling) requireCondition(Object.entries(directFilingAnchor).every(([key, value]) => pin[key] === value), error);
    if (requiresCutoff) requireCondition(Object.entries(weeklyCutoffAnchor).every(([key, value]) => pin[key] === value), error);
    if (requiresBuyerScope) requireCondition(Object.entries(buyerScopeAnchor).every(([key, value]) => pin[key] === value), error);
    if (requiresCoverage) requireCondition(Object.entries(weeklyCoverageAnchor).every(([key, value]) => pin[key] === value), error);
    if (requiresDashboard) requireCondition(Object.entries(dashboardAnchor).every(([key, value]) => pin[key] === value), error);
    if (requiresWeekly) requireCondition(Object.entries(weeklyAnchor).every(([key, value]) => pin[key] === value), error);
    if (requiresBacklog) requireCondition(Object.entries(backlogAnchor).every(([key, value]) => pin[key] === value), error);
    if (migrationAnchor) requireCondition(Object.keys(pin).every(key => pin[key] === migrationAnchor[key]), error);
    const { original, chain } = verifyCompletedReporter({ records, manifest: successor, pin, error, bindOriginal: true });
    let previousLock = successor.candidate.lockDigest;
    if (isTermsPilot(successor)) previousLock = BACKLOG_APP_REPORTER_RELEASE.candidate.lockDigest;
    if (crossesBacklogLock) previousLock = AUTOMATION_REPORTER_RELEASE.candidate.lockDigest;
    if (crossesOutlookStartupLock) previousLock = OUTLOOK_STARTUP_BASE_SOURCE.lockDigest;
    requireCondition(original.runtimeProfile === manifest.runtimeProfile && original.candidate.lockDigest === previousLock
      && new Set(chain.map(row => row.id)).size === chain.length
      && chain.every(row => Number.isSafeInteger(row.id) && row.id > 0), error);
    if (crossesOutlookStartupLock) {
      requireCondition(original.releaseId === decemberDashboardPilotRecoveryId
        && original.candidate.sourceDigest === OUTLOOK_STARTUP_BASE_SOURCE.sourceDigest, error);
    }
    if (isNomBWeeklyActivationContinuation(original)) {
      requireCondition(isRoutineAppReporterContinuation(successor) && !crossedWeeklyActivation && !migrationAnchor
        && !requiresFixedExtraCost && !requiresDirectFiling && !requiresCutoff && !requiresBuyerScope && !requiresCoverage
        && !requiresDashboard && !requiresWeekly && !requiresBacklog,error);
      try { verifyWeeklyConfigurationLineage({chain,manifest:original,successorPrevious:successor.previous}); }
      catch { throw Object.assign(new Error(error),{code:error}); }
      crossedWeeklyActivation = true;
      immediate ??= original;
      successor = original;
      continue;
    }
    // The prior exact release and the fresh protected baseline have distinct
    // configuration digests. Only this identified edge can carry both pins.
    let predecessorConfiguration = configurationDigest;
    if (requiresKenNomB) predecessorConfiguration = KEN_NOM_B_WEEKLY_LIVE.configurationDigest;
    if (successor.candidate.sha === nomBRevisionStage.candidate.sha || isIssuedReceivableFollowup(successor)) {
      requireCondition(isGmDirectChargeReview(original)
        && configurationDigest === NOM_B_REVISION_STAGE_LIVE.configurationDigest, error);
      predecessorConfiguration = ALIGNED_NOM_B_PILOT_LIVE.configurationDigest;
    }
    requireCondition(original.previous.configurationDigest === predecessorConfiguration, error);
    if (requiresKenNomB) {
      requireCondition(isRoutineAppReporterContinuation(original) && original.previous.schemaDigest === schemaDigest, error);
    }
    else if (requiresForwardNomB) {
      requireCondition(isAlignedNomBPilotStage(successor) && isDisputeHandoffContinuation(original)
        && Object.entries(nomBForwardLive).every(([key, value]) => successor.previous[key] === value), error);
    }
    else if (isAlignedNomBPilotStage(successor)) {
      requireCondition(isGmDirectChargeReview(original)
        && successor.previous.sha === alignedNomBPilotStage.previousSha
        && successor.previous.deploymentId === alignedNomBPilotStage.previousDeploymentId
        && original.previous.schemaDigest === schemaDigest, error);
    }
    else if (isDisputeHandoffContinuation(successor)) {
      requireCondition(isIssuedReceivableFollowup(original) && original.previous.schemaDigest === schemaDigest, error);
    }
    else if (isGmDirectChargeReview(successor)) {
      requireCondition(isHkAgentChargeReview(original)
        && Object.entries(HK_AGENT_CHARGES_LIVE).every(([key, value]) => successor.previous[key] === value), error);
    }
    else if (isDisabledAfterReview(successor) || isHkAgentChargeReview(successor)) {
      requireCondition(isExceptionReviewRelease(original)
        && Object.entries(EXCEPTION_REVIEW_LIVE).every(([key, value]) => successor.previous[key] === value), error);
    }
    else if (isExceptionReviewRelease(successor)) {
      requireCondition(isRenewalScheduler(original)
        && Object.entries(RENEWAL_LIVE).every(([key, value]) => successor.previous[key] === value), error);
    }
    else if (isRenewalScheduler(successor)) {
      requireCondition(isContractRegister(original)
        && Object.entries(REGISTER_LIVE).every(([key, value]) => successor.previous[key] === value), error);
    }
    else if (isContractRegister(successor)) {
      requireCondition(isPostInvoiceGmReasonContinuation(original)
        && Object.entries(POST_GM_LIVE).every(([key, value]) => successor.previous[key] === value), error);
    }
    else if (requiresPendingTrader) {
      requireCondition(isPendingTraderContinuation(original)
        && Object.entries(NOM_B_POST_PENDING_TRADER_LIVE).every(([key, value]) => successor.previous[key] === value), error);
    }
    else if (requiresPairedCharge) {
      requireCondition(isVariableChargePairedGmContinuation(original) && original.releaseId === pairedChargeAnchor.releaseId
        && Object.entries(ELEKTRA_POST_DOLPHIN_LIVE).every(([key, value]) => successor.previous[key] === value), error);
    }
    else if (requiresAiCatalog) {
      requireCondition(isAiModelCatalogContinuation(original)
        && Object.entries(AI_MODEL_CATALOG_LIVE).every(([key, value]) => successor.previous[key] === value), error);
    }
    else if (requiresEmailRouter) {
      requireCondition(isEmailRouterDestinationContinuation(original) && original.previous.schemaDigest === schemaDigest, error);
    }
    else if (requiresTerms) {
      requireCondition(isTermsPilot(original) && original.previous.schemaDigest === schemaDigest, error);
    }
    else if (requiresFixedExtraCost) requireCondition(isFixedExtraCostContinuation(original) && original.previous.schemaDigest === schemaDigest, error);
    else if (requiresDirectFiling) requireCondition(isDirectFilingContinuation(original) && original.previous.schemaDigest === schemaDigest, error);
    else if (requiresCutoff) requireCondition(isWeeklyCutoffContinuation(original) && original.previous.schemaDigest === schemaDigest, error);
    else if (requiresBuyerScope) requireCondition(isBuyerScopeContinuation(original) && original.previous.schemaDigest === schemaDigest, error);
    else if (requiresCoverage) requireCondition(isWeeklyCoverageContinuation(original) && original.previous.schemaDigest === schemaDigest, error);
    else if (requiresDashboard) requireCondition(isDashboardClearContinuation(original) && original.previous.schemaDigest === schemaDigest, error);
    else if (requiresWeekly) requireCondition(isWeeklyOutcomeContinuation(original) && original.previous.schemaDigest === schemaDigest, error);
    else if (requiresBacklog) requireCondition(isBacklogAppReporterContinuation(original) && original.previous.schemaDigest === schemaDigest, error);
    else if (crossesBacklogLock) requireCondition(isReleaseListAutomation(original), error);
    else if (atAnchor) requireCondition(isReleaseListReporterContinuation(original), error);
    else if (isTermsPilot(successor)) {
      // Verify the exact applied Terms migration linking the prior storage
      // fingerprint to the current schema before accepting reporter continuity.
      const { readTermsMigrationRecovery } = await import('./terms-migration-recovery.mjs');
      const migrated = termsRecovery ?? await readTermsMigrationRecovery({ github, manifest: successor });
      requireCondition(isRoutineAppReporterContinuation(original)
        && digest(original) === '9cf939698179f804f006d566ab25b77e5e95464cbfbf25415a2348ce0bc80248'
        && original.previous.schemaDigest === 'a90ffc4971a015a8f6c0ccce5635d532f553b6ca977acfd3f9e6b28866ab66b3'
        && migrated.baselineSchemaDigest === '2afab6be52a4754295cf0b7b5b6ff59ab154c279ccf4c14bfc278c74abe22e93'
        && migrated.schemaDigest === schemaDigest && schemaDigest === '40853e288704288e4c9830b3382b4a049fcd5686ac2e34f73a8f6d22b88b8ca5', error);
    }
    else if (isRoutineAppReporterContinuation(successor) || isNomBWeeklyActivationContinuation(successor)
      || isVariableChargePairedGmContinuation(successor) || isPostInvoiceGmReasonContinuation(successor)) {
      requireCondition(original.previous.schemaDigest === schemaDigest
        && (isRoutineAppReporterContinuation(original) || isFixedExtraCostContinuation(original)
          || isReviewedRosterContinuation(original)), error);
      if (isFixedExtraCostContinuation(original)) {
        requireCondition(Object.entries(fixedExtraCostAnchor).every(([key, value]) => pin[key] === value), error);
      }
    }
    else requireCondition(isOrdinaryAppReporterContinuation(original) && original.previous.schemaDigest === schemaDigest, error);
    termsRecovery = await verifyOrdinaryReporterJournal({ github, chain, original, pin, deploymentId, schemaDigest, migrationAnchor })
      ?? termsRecovery;
    if (atAnchor) return { immediate: immediate ?? original, anchor: original };
    immediate ??= original;
    successor = original;
  }
  throw new Error(error);
}

async function verifyOrdinaryReporterJournal({ github, chain, original, pin, deploymentId, schemaDigest, migrationAnchor }) {
  const error = ordinaryLineageError;
  const { releaseId, manifestHash } = pin;
  requireCondition(!chain.some(row =>
    /^(?:rollback\.|salesforce\.|staff_payment\.|trade_fx\.|nom_b_weekly_|signing_(?:setup|provider)\.|release\.terminated$|approval\.reconfirmed$)/u.test(row.payload.event)
    || (!migrationAnchor && row.payload.event.startsWith('prerequisites.'))), error);
  const event = (name, id) => {
    const matches = chain.filter(row => row.payload.event === name);
    requireCondition(matches.length === 1 && (id === undefined || matches[0].id === id), error);
    return matches[0];
  };
  const prepared = event('release.prepared', pin.prepared);
  const build = event('build.passed');
  const stageIntent = event('stage.intent');
  const stage = event('stage.result');
  const smoke = event('smoke.passed');
  const approval = event('approval.accepted', migrationAnchor?.approval);
  const promotionIntent = event('promote.intent');
  const promotion = event('promote.result', pin.promotion);
  const live = event('live.passed', pin.live);
  const completion = event('release.complete', pin.completed);
  const ordered = (...rows) => rows.every((row, index) => index === 0 || row.payload.sequence > rows[index - 1].payload.sequence);
  requireCondition(prepared.payload.sequence === 0
    && ordered(prepared, build, stageIntent, stage, smoke, approval, promotionIntent, promotion, live, completion), error);
  const { buildId } = original.build;
  const { artifactDigest } = build.payload.data;
  const binding = tradeFxRuntimeProfileBinding(original);
  const previousDeploymentId = original.previous.deploymentId;
  const candidateSha = original.candidate.sha;
  assertBuildReceipt(build.payload.data, original);
  const verifyOperation = (phase, intent, applied, request) => {
    const operationId = `${releaseId}-${phase}`;
    const result = applied.payload.data.result;
    requireCondition(digest(intent.payload.data) === digest({ operationId, requestHash: digest(request), request })
      && applied.payload.data.operationId === operationId && applied.payload.data.outcome === 'applied'
      && result?.id === deploymentId && result.sha === candidateSha && result.manifestHash === manifestHash
      && result.target === 'production' && result.buildId === buildId && result.artifactDigest === artifactDigest
      && result.tradeFxRuntimeDigest === binding.tradeFxRuntimeDigest
      && result.tradeFxReporterDigest === binding.tradeFxReporterDigest, error);
    return result;
  };
  const staged = verifyOperation('stage', stageIntent, stage, { buildId, artifactDigest, candidateSha,
    previousDeploymentId, target: 'production', skipDomain: true, ...binding });
  const promoted = verifyOperation('promote', promotionIntent, promotion, { deploymentId, previousDeploymentId, buildId });
  requireCondition(deploymentId !== previousDeploymentId && promoted.state === 'READY'
    && live.payload.data.tradeFxDedicatedReporter.buildId === buildId, error);
  assertSmokeProof(smoke.payload.data, original, staged);
  assertAuthorization(approval.payload.data, original, staged, Date.parse(approval.created_at));
  if (!migrationAnchor) return;

  const migration = event('prerequisites.result', migrationAnchor.migration);
  const saved = event('prerequisites.passed');
  const postMigrationSmoke = event('prerequisites.smoke_passed', migrationAnchor.postMigrationSmoke);
  const prerequisite = migration.payload.data;
  requireCondition(approval.payload.data.runId === migrationAnchor.runId
    && ordered(approval, migration, saved, postMigrationSmoke, promotionIntent)
    && digest(saved.payload.data) === digest(prerequisite.result)
    && postMigrationSmoke.payload.data.prerequisiteDigest === digest(prerequisite.result)
    && schemaDigest === migrationAnchor.schemaDigest
    && dedicatedReporterSchemaDigest(original, 'promote', manifestHash, prerequisite) === schemaDigest, error);
  assertSmokeProof(postMigrationSmoke.payload.data, original, staged, { afterPrerequisites: true });
  if (migrationAnchor === termsAnchor) {
    const intent = event('prerequisites.intent');
    const operationId = `${releaseId}-prerequisites`;
    const request = { planDigest: digest(original.prerequisites), candidateSha };
    const { readTermsMigrationRecovery } = await import('./terms-migration-recovery.mjs');
    const recovered = await readTermsMigrationRecovery({ github, manifest: original });
    requireCondition(ordered(approval, intent, migration)
      && recovered.schemaDigest === schemaDigest
      && completion.payload.recordHash === termsAnchor.completionHash
      && digest(intent.payload.data) === digest({ operationId, requestHash: digest(request), request })
      && digest(prerequisite.result.completedOperations) === digest([{ operationId: recovered.operationId,
        evidenceDigest: recovered.evidenceDigest, verified: true, intentRecorded: true }]), error);
    return recovered;
  }
  if ([automationAnchor, emailRouterAnchor, aiCatalogAnchor, pairedChargeAnchor, pendingTraderAnchor, postGmAnchor, registerAnchor, disputeHandoffAnchor].includes(migrationAnchor)) {
    const intent = event('prerequisites.intent');
    const submitting = event('prerequisites.database_submitting');
    const operationId = `${releaseId}-prerequisites`;
    const request = { planDigest: digest(original.prerequisites), candidateSha };
    const operations = prerequisite.result.completedOperations;
    requireCondition(ordered(approval, intent, submitting, migration)
      && completion.payload.recordHash === migrationAnchor.completionHash
      && digest(intent.payload.data) === digest({ operationId, requestHash: digest(request), request })
      && digest(submitting.payload.data) === digest({ operationId, operationDigest: digest({ manifestHash, operationId, request }) })
      && operations?.length === 1 && operations[0]?.operationId === operationId
      && operations[0].verified === true && operations[0].intentRecorded === true
      && isDigest(operations[0].evidenceDigest), error);
  }
}

function findCompletedReporterPin({ records, deploymentId, error }) {
  const completions = records.filter(row => row.payload?.event === 'release.complete' && row.payload.data?.deploymentId === deploymentId);
  requireCondition(completions.length === 1, error);
  const { releaseId, manifestHash } = completions[0].payload;
  const pin = { releaseId, manifestHash, completed: completions[0].id };
  for (const [key, type] of [['prepared', 'release.prepared'], ['promotion', 'promote.result'], ['live', 'live.passed']]) {
    const matches = records.filter(row => row.payload?.releaseId === releaseId && row.payload.event === type);
    requireCondition(matches.length === 1, error);
    pin[key] = matches[0].id;
  }
  const ordered = [pin.prepared, pin.promotion, pin.live, pin.completed].map(id => records.find(row => row.id === id).payload.sequence);
  requireCondition(ordered.every((sequence, i) => Number.isSafeInteger(sequence) && (i === 0 || sequence > ordered[i - 1])), error);
  return pin;
}

function verifyCompletedReporter({ records, manifest, pin, error, current, bindOriginal = Boolean(current) }) {
  const { releaseId, manifestHash } = pin;
  const { repository } = targets();
  const { sha, deploymentId } = manifest.previous;
  const owned = records.filter((row) => row.payload?.releaseId === releaseId);
  requireCondition(owned.every((row) => row.sha === sha && row.ref === sha && row.environment === environment
    && row.task === 'fcos-release-journal' && row.creator?.login === 'github-actions[bot]' && row.creator.id === 41898282
    && row.repository_url === `https://api.github.com/repos/${repository}`), error);
  const chain = validateChain(owned, manifestHash, releaseId);
  requireCondition(owned.length === chain.length && !pendingOperations(chain).length, error);
  function event(id, type) {
    const record = chain.find((row) => row.id === id);
    requireCondition(record?.payload.event === type, error);
    return record.payload.data;
  }
  const original = event(pin.prepared, 'release.prepared').manifest;
  validateManifest(original);
  const promotion = event(pin.promotion, 'promote.result');
  const live = event(pin.live, 'live.passed');
  const completion = event(pin.completed, 'release.complete');
  const binding = tradeFxRuntimeProfileBinding(bindOriginal ? original : manifest);
  if (current) requireCondition(original.runtimeProfile === manifest.runtimeProfile
    && original.selection.database === false && original.selection.salesforce === false
    && original.previous.schemaDigest === current.schemaDigest
    && original.previous.configurationDigest === current.configurationDigest
    && current.tradeFxRuntimeDigest === binding.tradeFxRuntimeDigest
    && current.tradeFxReporterDigest === binding.tradeFxReporterDigest, error);
  const report = live.tradeFxDedicatedReporter;
  requireCondition(digest(original) === manifestHash && original.candidate.sha === sha
    && original.reportingActorHash === manifest.reportingActorHash && original.reporterConfigDigest === manifest.reporterConfigDigest
    && promotion.outcome === 'applied' && promotion.result.id === deploymentId && promotion.result.sha === sha
    && promotion.result.buildId === original.build.buildId && promotion.result.manifestHash === manifestHash
    && promotion.result.tradeFxRuntimeDigest === binding.tradeFxRuntimeDigest
    && promotion.result.tradeFxReporterDigest === binding.tradeFxReporterDigest
    && live.deploymentId === deploymentId && live.buildId === original.build.buildId && live.observationMs >= 300_000
    && live.passed === true && live.businessWrites === 0 && completion.deploymentId === deploymentId
    && report?.actorHash === manifest.reportingActorHash && report.candidateSha === sha
    && report.deploymentId === deploymentId && report.manifestHash === manifestHash
    && report.signedReadVerified === true && report.reportReadComplete === true
    && report.permissionsReadOnlyVerified === true && report.businessWrites === 0, error);
  return { original, chain };
}
