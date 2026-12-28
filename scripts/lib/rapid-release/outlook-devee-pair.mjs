import { digest, requireCondition as check, targets } from './contract.mjs';
import { DeploymentJournal } from './journal.mjs';
import { rollbackOwnerScope } from './outlook-devee-wire.mjs';

// A separate rehearsal. No earlier install, approval or hosted lease is reusable.
export const pair = Object.freeze({
  applicationSha: '1e30b4b3470bb8952b9ca49e0a46c8f78c19dc02',
  bridgeSha: '03b89b321e0ac93b43485cc1df3e26ac5cce7988',
  live: Object.freeze({ sha: 'f8c2d64b9f8b33631c5ee7507083d06bbd323aee', deploymentId: 'dpl_EWNkTPHMSQxd2sHZWPrg5KA2JYk6' }),
  predecessor: Object.freeze({controllerSha: 'daf1b6b34dcede6c88000430a4e9949364c6737e', deploymentId: 8887440536, databaseReceiptId: 410}),
  projectId: 'prj_dviygOrSrbDYtWgIJdkSUYr18ekr',
  origin: 'https://fcos-outlook-startup-pilot.vercel.app',
  priorAttempt: Object.freeze({
    manifestHash: '0e203589a487915fb59f30532b8cf1accf9fc459322b1caaf92a0137846161e2',
    terminalHash: 'bc9fee822b69c923eef37dee37cb3ceab6acbbf4c0124a3f0a4349c16e38e40f',
    removalReceipt: 8887775779,
  }),
  mailbox: 'fcos-outlook-pilot@cosulich.com.hk',
  actorId: rollbackOwnerScope.actorId, cases: rollbackOwnerScope.cases,
  bridgeBody: '58504812801575269270547a86e0cc4c690b1262aff3d7de04476be32f0339e7',
  bridgeTest: '398cf7eaf930e54d5bc28862fe1e897bf3d8308017f65d883f94386e604a4e68',
  pilotSha256: '71a0352ac433830998d545ebafa276b22aa3c8f19619cdc790ddc78520bf4016',
  clientIdSha256: '740dffb16c9166021279f02cb49a4dd803abef2dfdfdad0af6ed49f20efa00df',
  metadata: Object.freeze({
    checkedAt: '2026-12-28T01:27:56.764Z',
    validationDigest: 'c75c362d1413a8ade1590d3c134304883ca7634692a637a5484126e569c5a278',
    installSha256: '05cf392332cb8a0157c74380a8044f8a4ca466d1e8e7786fe775117aa3565ea2',
    removeSha256: 'b067fb3b701bdb447e8884ca4470397e6f5eb175542be8f6bfc7a89b13219f81',
    classHashes: Object.freeze({ FCOSDeveeNomBRollback: '5b64847adf55f319764b0b1cca9668db13ef73f6a58cfc2b9687d7823301e7d7', FCOSDeveeNomBRollbackTest: '1196587d423fc4e4f8c7797886cfdced5b98fc8beae8f7ba4cc76e853094f42f' }),
    qualifiedInstallJob: '0AfHF000007SrOj0AK',
  }),
  workerSha256: 'fc900ffc436fdaf0f1d92fefeda1082a26995241434957e686f4296e963bdfba',
});
export const pairHash = digest(pair);
export const pairHandoverId = sha => 'fcos-nomb578-restricted-' + sha.slice(0, 12);

export function assertPairParent(parent, previous) {
  check(Object.entries(pair.predecessor).every(([k,v]) => parent?.[k] === v)
    && previous?.plan?.candidateSha === pair.live.sha && previous.plan.previousProductionId === pair.live.deploymentId,
  'DEVEE_PAIR_WRONG_PREDECESSOR');
}

export async function verifyPairHistory(github) {
  const ref = '/repos/' + targets().repository;
  const pins = [
    [8799552288, 265701760, '302381089e617e328c586cae8701a91f562d615ebcaddd4d56cd99d4f1b8ac9c'],
    [8799655237, 265701760, 'c1f96c09f6cdf149344f9aed4698da2a5e62e79b7c04711b23a5aa03e9fd10ac'],
    [8799716390, 265701760, 'e3895d18430bb1951b6dc023bb067ec9056d3e6a5fd045ef86ff988fb422e53b'],
    [8884730518, 41898282, 'a409fab8d74a4b4a4a7e3c5d5db538e3cf12e52af278f9251df9924a4253f64c'],
    [8885217743, 41898282, 'ad0de4edbed585bcefe8452cba41aa1452bba35173b11209474e8551e7b28a20'],
  ];
  const [jwt, cleanup, removal, stage, installed] = await Promise.all(pins.map(async ([id, actor, hash]) => {
    const row = await github.read(ref + '/deployments/' + id);
    check(row?.id === id && row.creator?.id === actor && row.payload?.recordHash === hash,
      'DEVEE_PAIR_EVIDENCE_CHANGED');
    return row;
  }));
  const old = cleanup.payload.data.result;
  check(jwt.payload.releaseId === cleanup.payload.releaseId && jwt.payload.releaseId === removal.payload.releaseId
    && jwt.payload.data.result.passed === false && removal.payload.data.outcome === 'verified'
    && ['exactFixtureIdsRemoved','noOpenSession','noResidualFiles','noResidualGrants','noResidualLicenses',
      'noResidualScopes','pilotInactive'].every(key => old?.[key] === true)
    && stage.sha === pair.applicationSha && stage.payload.event === 'smoke.passed' && stage.payload.data.businessWrites === 0
    && stage.payload.data.deploymentId === 'dpl_ECoYejKrcwQKJ3Ji5w7JPM6BxGTJ'
    && installed.sha === pair.bridgeSha && installed.payload.event === 'release.complete', 'DEVEE_PAIR_EVIDENCE_CHANGED');

  // The last worker stopped at the organization check. Require its exact closed
  // journal, including cleanup and removal, before starting a distinct run.
  const { manifestHash } = pair.priorAttempt;
  const original = new DeploymentJournal({ github, manifestHash, actorIds: [265701760],
    releaseId: 'outlook-devee-rollback-' + manifestHash.slice(0, 24) });
  assertClosedPairAttempt(await original.read());
}

export function assertClosedPairAttempt(records) {
  const { terminalHash, removalReceipt } = pair.priorAttempt;
  // Validate the terminal hash of the authenticated journal and the critical
  // effects. A failed exchange alone is never evidence of cleanup.
  const result = (index, id, operation) => {
    const row = records[index];
    if (row?.id === id && row.payload.event?.endsWith('.result')
      && row.payload.data.operationId?.endsWith(':' + operation)) return row.payload.data;
    return null;
  };
  const enrolled = result(14, 8887646378, 'enroll');
  const jwt = result(16, 8887682429, 'jwt');
  const clean = result(22, 8887741690, 'fixtures-cleanup');
  const removed = result(25, removalReceipt, 'remove');
  check(records.length === 26 && records[25].payload.recordHash === terminalHash
    && records[25].payload.event === 'outlook_devee_rollback_metadata.result'
    && removed?.outcome === 'verified' && removed.jobId === '0AfHF000007SpBd0AK'
    && enrolled?.result?.status === 'complete' && enrolled.result.noAccountAccess === true
    && jwt?.result?.passed === false
    && result(19, 8887702556, 'access-off') && result(21, 8887733308, 'data-off')
    && ['exactFixtureIdsRemoved', 'noOpenSession', 'noResidualFiles', 'noResidualGrants', 'noResidualLicenses',
      'noResidualScopes', 'pilotInactive'].every(key => clean?.result?.[key] === true),
  'DEVEE_PAIR_PREVIOUS_ATTEMPT_UNRESOLVED');
}
